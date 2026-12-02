import { AuthError, KeysUnavailable, type Verify } from '../auth.js';
import type { ApiResponse } from '../handler.js';
import { Conflict, pairId, type Account, type Pair, type ShareEvent, type Sharing, type SocialStore } from './store.js';

/**
 * Friends API (docs/spec-friends-activity.md): `/api/social/...`. Every call needs a valid access
 * token; the caller is always the token's `oid`. Other people are addressed by their public
 * account name, never by an ID sent in the request.
 */

export interface SocialRequest {
  method: string;
  /** Path after `/api/social/`, e.g. `requests/alex/accept`. */
  path: string;
  query: { get(name: string): string | null };
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}

export interface SocialDeps {
  verify: Verify;
  store: SocialStore;
  now?: () => Date;
  log?: (message: string, error?: unknown) => void;
}

/** After a decline, the same sender can ask again after this long (spec: cooldown). */
export const REQUEST_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
/** Shared events older than this are not accepted (the feed shows at most a week). */
const MAX_EVENT_AGE_MS = 8 * 24 * 60 * 60 * 1000;
const COLORS = 6;

export type Relationship = 'self' | 'none' | 'sent' | 'received' | 'friends';

export interface Person {
  name: string;
  displayName: string;
  /** 0–5: a stable avatar color. */
  color: number;
}

/** 3–24 letters, numbers or underscores; trimmed, lowercase, a leading @ ignored. */
export function normalizeName(input: string): string | null {
  const name = input.trim().replace(/^@/, '').toLowerCase();
  return /^[a-z0-9_]{3,24}$/.test(name) ? name : null;
}

function colorOf(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h % COLORS;
}

const person = (a: Account): Person => ({ name: a.name, displayName: a.displayName, color: colorOf(a.id) });
const other = (pair: Pair, me: string) => (pair.members[0] === me ? pair.members[1] : pair.members[0]);

function relationshipOf(pair: Pair | null, me: string): Relationship {
  if (!pair || pair.status === 'declined') return 'none';
  if (pair.status === 'friends') return 'friends';
  return pair.from === me ? 'sent' : 'received';
}

class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly extra: Record<string, unknown> = {}) {
    super(message);
  }
}

const json = (status: number, jsonBody?: unknown): ApiResponse => ({
  status,
  ...(jsonBody === undefined ? {} : { jsonBody }),
  headers: { 'Cache-Control': 'no-store' },
});

/** Small per-instance limiter for searches and outgoing requests (spec: rate limit). */
class Limiter {
  private hits = new Map<string, number[]>();
  constructor(private readonly max: number, private readonly windowMs: number) {}
  allow(key: string, now: number): boolean {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) return false;
    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }
}

export function createSocialHandler({ verify, store, now = () => new Date(), log = () => undefined }: SocialDeps) {
  const searches = new Limiter(30, 60_000);
  const requests = new Limiter(10, 60_000);

  async function body<T>(req: SocialRequest): Promise<T> {
    const text = await req.text();
    if (text.length > 4000) throw new HttpError(413, 'too-large', 'Too much data.');
    try {
      return (text ? JSON.parse(text) : {}) as T;
    } catch {
      throw new HttpError(400, 'invalid', 'The body is not JSON.');
    }
  }

  async function myAccount(me: string): Promise<Account> {
    const account = await store.getAccount(me);
    if (!account) throw new HttpError(409, 'no-account-name', 'Choose an account name first.');
    return account;
  }

  /** The account behind a public name, or 404. */
  async function byName(raw: string): Promise<Account> {
    const name = normalizeName(decodeURIComponent(raw));
    const id = name ? await store.nameOwner(name) : null;
    const account = id ? await store.getAccount(id) : null;
    if (!account) throw new HttpError(404, 'not-found', 'No account found. Check the spelling and try again.');
    return account;
  }

  async function relationshipWith(me: string, target: Account): Promise<{ relationship: Relationship; pair: Pair | null }> {
    if (target.id === me) return { relationship: 'self', pair: null };
    const pair = (await store.getPair(pairId(me, target.id)))?.doc ?? null;
    return { relationship: relationshipOf(pair, me), pair };
  }

  /** Whether `viewer` may see `event` right now: connected, owner still sharing, after both started. */
  function visible(event: ShareEvent, owner: Account, pair: Pair | undefined): boolean {
    if (!pair || pair.status !== 'friends' || !pair.acceptedAt || event.occurredAt < pair.acceptedAt) return false;
    const s = owner.sharing;
    if (event.kind === 'quest') return s.completions && !!s.completionsSince && event.occurredAt >= s.completionsSince;
    return s.milestones && !!s.milestonesSince && event.occurredAt >= s.milestonesSince;
  }

  function eventView(event: ShareEvent, owner: Account, viewer: string) {
    return {
      id: event.id,
      person: person(owner),
      kind: event.kind,
      ...(event.questType ? { questType: event.questType } : {}),
      // Titles follow the owner's current choice, also on earlier events.
      ...(event.title && owner.sharing.titles ? { title: event.title } : {}),
      occurredAt: event.occurredAt,
      cheers: event.cheers.length,
      cheered: event.cheers.includes(viewer),
    };
  }

  const routes: { method: string; pattern: RegExp; run: (me: string, req: SocialRequest, m: RegExpMatchArray) => Promise<ApiResponse> }[] = [
    {
      method: 'GET',
      pattern: /^me$/,
      run: async (me) => {
        const account = await store.getAccount(me);
        return json(200, { account: account ? { ...person(account), sharing: account.sharing } : null });
      },
    },
    {
      method: 'PUT',
      pattern: /^me$/,
      run: async (me, req) => {
        const input = await body<{ name?: string; displayName?: string }>(req);
        const displayName = (input.displayName ?? '').trim().slice(0, 40);
        const existing = await store.getAccount(me);
        if (existing) {
          // Account names are fixed in the first release; only the display name can change.
          if (displayName) await store.saveAccount({ ...existing, displayName });
          const account = displayName ? { ...existing, displayName } : existing;
          return json(200, { account: { ...person(account), sharing: account.sharing } });
        }
        const name = normalizeName(input.name ?? '');
        if (!name) throw new HttpError(400, 'invalid-name', 'Use 3–24 letters, numbers or underscores.');
        try {
          await store.claimName(name, me);
        } catch (e) {
          if (e instanceof Conflict && (await store.nameOwner(name)) !== me) {
            throw new HttpError(409, 'name-taken', 'That name was just taken. Choose another one.');
          }
          if (!(e instanceof Conflict)) throw e;
        }
        const account: Account = {
          id: me,
          name,
          displayName: displayName || name,
          createdAt: now().toISOString(),
          sharing: { completions: false, milestones: false, titles: false },
          muted: [],
        };
        await store.createAccount(account).catch((e) => {
          if (!(e instanceof Conflict)) throw e;
        });
        return json(201, { account: { ...person(account), sharing: account.sharing } });
      },
    },
    {
      method: 'DELETE',
      pattern: /^me$/,
      run: async (me) => {
        // Account deletion removes everything Friends holds about this person.
        const account = await store.getAccount(me);
        await store.deleteEventsOf(me);
        for (const pair of await store.pairsOf(me)) await store.deletePair(pair.id);
        if (account) {
          await store.deleteAccount(me);
          await store.releaseName(account.name);
        }
        return json(204);
      },
    },
    {
      method: 'GET',
      pattern: /^names\/([^/]+)$/,
      run: async (me, _req, m) => {
        const name = normalizeName(decodeURIComponent(m[1]));
        if (!name) return json(200, { name: null, available: false });
        const owner = await store.nameOwner(name);
        return json(200, { name, available: !owner || owner === me });
      },
    },
    {
      method: 'PUT',
      pattern: /^sharing$/,
      run: async (me, req) => {
        const input = await body<Partial<Sharing>>(req);
        const account = await myAccount(me);
        const at = now().toISOString();
        const s = account.sharing;
        const completions = input.completions ?? s.completions;
        const milestones = input.milestones ?? s.milestones;
        const sharing: Sharing = {
          completions,
          // Turning a type on starts a new window: earlier actions stay private.
          completionsSince: completions ? (s.completions ? s.completionsSince : at) : undefined,
          milestones,
          milestonesSince: milestones ? (s.milestones ? s.milestonesSince : at) : undefined,
          titles: input.titles ?? s.titles,
        };
        await store.saveAccount({ ...account, sharing });
        return json(200, { sharing });
      },
    },
    {
      method: 'GET',
      pattern: /^search$/,
      run: async (me, req) => {
        if (!searches.allow(me, now().getTime())) throw new HttpError(429, 'rate-limit', 'Too many searches. Try again in a minute.');
        await myAccount(me);
        const name = normalizeName(req.query.get('name') ?? '');
        const id = name ? await store.nameOwner(name) : null;
        const target = id ? await store.getAccount(id) : null;
        if (!target) return json(200, { result: null });
        const { relationship } = await relationshipWith(me, target);
        return json(200, { result: { ...person(target), relationship } });
      },
    },
    {
      method: 'GET',
      pattern: /^people$/,
      run: async (me) => {
        const account = await myAccount(me);
        const pairs = (await store.pairsOf(me)).filter((p) => p.status !== 'declined');
        const people = new Map((await store.getAccounts(pairs.map((p) => other(p, me)))).map((a) => [a.id, a]));
        const friends = [];
        const received = [];
        const sent = [];
        for (const pair of pairs) {
          const who = people.get(other(pair, me));
          if (!who) continue;
          if (pair.status === 'friends') friends.push({ ...person(who), since: pair.acceptedAt, muted: account.muted.includes(who.id) });
          else if (pair.from === me) sent.push({ ...person(who), at: pair.createdAt });
          else received.push({ ...person(who), at: pair.createdAt });
        }
        const byName = (a: { displayName: string }, b: { displayName: string }) => a.displayName.localeCompare(b.displayName);
        const newest = (a: { at: string }, b: { at: string }) => b.at.localeCompare(a.at);
        return json(200, { friends: friends.sort(byName), received: received.sort(newest), sent: sent.sort(newest) });
      },
    },
    {
      method: 'POST',
      pattern: /^requests$/,
      run: async (me, req) => {
        if (!requests.allow(me, now().getTime())) throw new HttpError(429, 'rate-limit', 'Too many requests. Try again in a minute.');
        await myAccount(me);
        const input = await body<{ name?: string }>(req);
        const target = await byName(input.name ?? '');
        const { relationship, pair } = await relationshipWith(me, target);
        if (relationship === 'self') throw new HttpError(400, 'self', 'This is you.');
        if (relationship !== 'none') return json(200, { relationship });
        const at = now().toISOString();
        const fresh: Pair = { id: pairId(me, target.id), members: [me, target.id].sort() as [string, string], status: 'pending', from: me, createdAt: at };
        if (pair?.status === 'declined') {
          if (pair.from === me && now().getTime() - Date.parse(pair.declinedAt ?? at) < REQUEST_COOLDOWN_MS) {
            throw new HttpError(429, 'cooldown', 'You can send another request to this person later.');
          }
          const current = await store.getPair(fresh.id);
          if (current) await store.replacePair(fresh, current.etag).catch(() => undefined);
        } else {
          try {
            await store.createPair(fresh);
          } catch (e) {
            if (!(e instanceof Conflict)) throw e;
            // Both sent at the same time: the first request stands.
          }
        }
        const latest = (await store.getPair(fresh.id))?.doc ?? null;
        return json(200, { relationship: relationshipOf(latest, me) });
      },
    },
    {
      method: 'POST',
      pattern: /^requests\/([^/]+)\/(accept|decline)$/,
      run: async (me, _req, m) => {
        const target = await byName(m[1]);
        const id = pairId(me, target.id);
        const current = await store.getPair(id);
        const rel = relationshipOf(current?.doc ?? null, me);
        if (!current || rel !== 'received') {
          if (m[2] === 'accept' && rel === 'friends') return json(200, { relationship: 'friends' });
          throw new HttpError(409, 'not-pending', 'This request is no longer pending.', { relationship: rel });
        }
        const at = now().toISOString();
        const next: Pair = m[2] === 'accept'
          ? { ...current.doc, status: 'friends', acceptedAt: at }
          : { ...current.doc, status: 'declined', declinedAt: at };
        try {
          await store.replacePair(next, current.etag);
        } catch (e) {
          if (!(e instanceof Conflict)) throw e;
          const latest = (await store.getPair(id))?.doc ?? null;
          throw new HttpError(409, 'not-pending', 'This request is no longer pending.', { relationship: relationshipOf(latest, me) });
        }
        return m[2] === 'accept' ? json(200, { relationship: 'friends' }) : json(204);
      },
    },
    {
      method: 'DELETE',
      pattern: /^requests\/([^/]+)$/,
      run: async (me, _req, m) => {
        const target = await byName(m[1]);
        const current = await store.getPair(pairId(me, target.id));
        if (relationshipOf(current?.doc ?? null, me) === 'sent') await store.deletePair(current!.doc.id);
        return json(204);
      },
    },
    {
      method: 'DELETE',
      pattern: /^friends\/([^/]+)$/,
      run: async (me, _req, m) => {
        const target = await byName(m[1]);
        const current = await store.getPair(pairId(me, target.id));
        if (current?.doc.status === 'friends') await store.deletePair(current.doc.id);
        const account = await store.getAccount(me);
        if (account?.muted.includes(target.id)) await store.saveAccount({ ...account, muted: account.muted.filter((x) => x !== target.id) });
        return json(204);
      },
    },
    {
      method: 'PUT',
      pattern: /^mutes\/([^/]+)$/,
      run: async (me, _req, m) => {
        const account = await myAccount(me);
        const target = await byName(m[1]);
        if (!account.muted.includes(target.id)) await store.saveAccount({ ...account, muted: [...account.muted, target.id] });
        return json(204);
      },
    },
    {
      method: 'DELETE',
      pattern: /^mutes\/([^/]+)$/,
      run: async (me, _req, m) => {
        const account = await myAccount(me);
        const target = await byName(m[1]);
        await store.saveAccount({ ...account, muted: account.muted.filter((x) => x !== target.id) });
        return json(204);
      },
    },
    {
      method: 'POST',
      pattern: /^events$/,
      run: async (me, req) => {
        const input = await body<{ id?: string; kind?: string; questType?: string; title?: string; occurredAt?: string }>(req);
        const account = await store.getAccount(me);
        if (!account) return json(204); // no account name yet: nothing is shared
        const at = Date.parse(input.occurredAt ?? '');
        if (!/^[a-f0-9]{16,64}$/.test(input.id ?? '') || (input.kind !== 'quest' && input.kind !== 'milestone') || Number.isNaN(at)) {
          throw new HttpError(400, 'invalid', 'Not a shareable event.');
        }
        const t = now().getTime();
        if (at > t + 5 * 60_000 || t - at > MAX_EVENT_AGE_MS) return json(204);
        const occurredAt = new Date(at).toISOString();
        const s = account.sharing;
        const since = input.kind === 'quest' ? (s.completions ? s.completionsSince : undefined) : (s.milestones ? s.milestonesSince : undefined);
        // Only actions after the owner turned sharing on; nothing else is stored.
        if (!since || occurredAt < since) return json(204);
        const title = input.kind === 'quest' && s.titles ? input.title?.trim().slice(0, 80) : undefined;
        const event: ShareEvent = {
          id: input.id!,
          ownerId: me,
          kind: input.kind,
          ...(input.kind === 'quest' && (input.questType === 'main' || input.questType === 'side') ? { questType: input.questType } : {}),
          ...(title ? { title } : {}),
          occurredAt,
          cheers: [],
        };
        await store.addEvent(event);
        return json(201, { id: event.id });
      },
    },
    {
      method: 'GET',
      pattern: /^feed$/,
      run: async (me, req) => {
        const account = await myAccount(me);
        const fromParam = Date.parse(req.query.get('from') ?? '');
        const from = new Date(Number.isNaN(fromParam) ? now().getTime() - 7 * 86_400_000 : fromParam).toISOString();
        const pairs = new Map((await store.pairsOf(me)).filter((p) => p.status === 'friends').map((p) => [other(p, me), p]));
        const friendIds = [...pairs.keys()].filter((id) => !account.muted.includes(id));
        const owners = new Map((await store.getAccounts(friendIds)).map((a) => [a.id, a]));
        const events = await store.eventsOf(friendIds, from);
        return json(200, {
          events: events
            .filter((e) => owners.has(e.ownerId) && visible(e, owners.get(e.ownerId)!, pairs.get(e.ownerId)))
            .map((e) => eventView(e, owners.get(e.ownerId)!, me)),
        });
      },
    },
    {
      method: 'PUT',
      pattern: /^events\/([^/]+)\/([a-f0-9]{16,64})\/cheer$/,
      run: (me, _req, m) => cheer(me, m[1], m[2], true),
    },
    {
      method: 'DELETE',
      pattern: /^events\/([^/]+)\/([a-f0-9]{16,64})\/cheer$/,
      run: (me, _req, m) => cheer(me, m[1], m[2], false),
    },
  ];

  async function cheer(me: string, ownerName: string, id: string, on: boolean): Promise<ApiResponse> {
    await myAccount(me);
    const owner = await byName(ownerName);
    const pair = (await store.getPair(pairId(me, owner.id)))?.doc;
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await store.getEvent(owner.id, id);
      if (!current || !visible(current.doc, owner, pair)) throw new HttpError(404, 'not-found', 'This activity is no longer available.');
      const has = current.doc.cheers.includes(me);
      if (has === on) return json(200, { cheers: current.doc.cheers.length, cheered: on });
      const cheers = on ? [...current.doc.cheers, me] : current.doc.cheers.filter((x) => x !== me);
      try {
        await store.replaceEvent({ ...current.doc, cheers }, current.etag);
        return json(200, { cheers: cheers.length, cheered: on });
      } catch (e) {
        if (!(e instanceof Conflict)) throw e;
      }
    }
    throw new HttpError(409, 'conflict', 'Busy. Try again.');
  }

  return async function handle(req: SocialRequest): Promise<ApiResponse> {
    try {
      const me = await verify(req.headers.get('authorization'));
      const path = req.path.replace(/^\/+|\/+$/g, '');
      const method = req.method.toUpperCase();
      for (const route of routes) {
        const m = route.method === method ? path.match(route.pattern) : null;
        if (m) return await route.run(me, req, m);
      }
      return json(404, { error: 'not-found', message: 'Unknown Friends call.' });
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.code, message: e.message, ...e.extra });
      if (e instanceof AuthError) return { ...json(e.status, { error: e.status === 401 ? 'auth' : 'forbidden', message: e.message }), headers: { 'Cache-Control': 'no-store', ...(e.status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {}) } };
      if (e instanceof KeysUnavailable) {
        log('could not fetch signing keys', e);
        return json(503, { error: 'server', message: 'Sign-in check is unavailable. Try again later.' });
      }
      const status = (e as { code?: number })?.code;
      if (status === 429) return json(429, { error: 'rate-limit', message: 'Too many requests. Try again shortly.' });
      log('friends request failed', e);
      return json(500, { error: 'server', message: 'Something went wrong. Try again.' });
    }
  };
}
