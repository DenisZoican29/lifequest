import { describe, expect, it } from 'vitest';

import { AuthError } from '../src/auth.js';
import { createSocialHandler, normalizeName, REQUEST_COOLDOWN_MS } from '../src/social/handler.js';
import { Conflict, type Account, type Pair, type ShareEvent, type SocialStore, type Versioned } from '../src/social/store.js';

/** Cosmos stand-in with the same guarantees: unique names and pairs, ETags on pairs and events. */
class FakeSocial implements SocialStore {
  accounts = new Map<string, Account>();
  names = new Map<string, string>();
  pairs = new Map<string, Versioned<Pair>>();
  events = new Map<string, Versioned<ShareEvent>>();
  private n = 0;
  private tag = () => `"e${++this.n}"`;
  async getAccount(id: string) { return structuredClone(this.accounts.get(id) ?? null); }
  async getAccounts(ids: string[]) { return ids.flatMap((id) => (this.accounts.has(id) ? [structuredClone(this.accounts.get(id)!)] : [])); }
  async createAccount(a: Account) { if (this.accounts.has(a.id)) throw new Conflict(); this.accounts.set(a.id, structuredClone(a)); }
  async saveAccount(a: Account) { this.accounts.set(a.id, structuredClone(a)); }
  async deleteAccount(id: string) { this.accounts.delete(id); }
  async claimName(name: string, userId: string) { if (this.names.has(name)) throw new Conflict(); this.names.set(name, userId); }
  async nameOwner(name: string) { return this.names.get(name) ?? null; }
  async releaseName(name: string) { this.names.delete(name); }
  async getPair(id: string) { return structuredClone(this.pairs.get(id) ?? null); }
  async createPair(p: Pair) { if (this.pairs.has(p.id)) throw new Conflict(); this.pairs.set(p.id, { doc: structuredClone(p), etag: this.tag() }); }
  async replacePair(p: Pair, etag: string) { if (this.pairs.get(p.id)?.etag !== etag) throw new Conflict(); this.pairs.set(p.id, { doc: structuredClone(p), etag: this.tag() }); }
  async deletePair(id: string) { this.pairs.delete(id); }
  async pairsOf(userId: string) { return [...this.pairs.values()].map((v) => structuredClone(v.doc)).filter((p) => p.members.includes(userId)); }
  async addEvent(e: ShareEvent) { const k = `${e.ownerId}/${e.id}`; if (!this.events.has(k)) this.events.set(k, { doc: structuredClone(e), etag: this.tag() }); }
  async getEvent(ownerId: string, id: string) { return structuredClone(this.events.get(`${ownerId}/${id}`) ?? null); }
  async replaceEvent(e: ShareEvent, etag: string) { const k = `${e.ownerId}/${e.id}`; if (this.events.get(k)?.etag !== etag) throw new Conflict(); this.events.set(k, { doc: structuredClone(e), etag: this.tag() }); }
  async eventsOf(ownerIds: string[], from: string) {
    return [...this.events.values()].map((v) => structuredClone(v.doc))
      .filter((e) => ownerIds.includes(e.ownerId) && e.occurredAt >= from)
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
  }
  async deleteEventsOf(ownerId: string) { for (const k of [...this.events.keys()]) if (k.startsWith(`${ownerId}/`)) this.events.delete(k); }
}

function setup() {
  const store = new FakeSocial();
  let now = Date.parse('2026-12-03T09:00:00Z');
  // Tokens are checked elsewhere (data.test.ts); here "Bearer <oid>" stands for a verified token.
  const verify = async (h: string | null | undefined) => {
    const m = /^Bearer (\S+)$/.exec(h ?? '');
    if (!m) throw new AuthError(401, 'Sign in to sync.');
    return m[1];
  };
  const handle = createSocialHandler({ verify, store, now: () => new Date(now) });
  const call = async (who: string | null, method: string, path: string, body?: unknown, query: Record<string, string> = {}) => {
    const res = await handle({
      method,
      path,
      query: { get: (k) => query[k] ?? null },
      headers: { get: (k) => (k.toLowerCase() === 'authorization' && who ? `Bearer ${who}` : null) },
      text: async () => (body === undefined ? '' : JSON.stringify(body)),
    });
    return { status: res.status, body: res.jsonBody as Record<string, any> };
  };
  const as = (who: string) => ({
    get: (path: string, query?: Record<string, string>) => call(who, 'GET', path, undefined, query),
    put: (path: string, body?: unknown) => call(who, 'PUT', path, body ?? {}),
    post: (path: string, body?: unknown) => call(who, 'POST', path, body ?? {}),
    del: (path: string) => call(who, 'DELETE', path),
  });
  return { store, call, as, advance: (ms: number) => (now += ms), iso: () => new Date(now).toISOString() };
}

async function twoFriends() {
  const t = setup();
  const alex = t.as('id-alex');
  const maya = t.as('id-maya');
  await alex.put('me', { name: 'Alex', displayName: 'Alex' });
  await maya.put('me', { name: 'maya', displayName: 'Maya' });
  await alex.post('requests', { name: '@maya' });
  await maya.post('requests/alex/accept');
  return { ...t, alex, maya };
}

const eventId = (n: number) => n.toString(16).padStart(32, 'a');

describe('account names', () => {
  it('normalizes: trims, drops a leading @, lowercases; 3–24 letters, numbers or underscores', () => {
    expect(normalizeName('  @Alex_99 ')).toBe('alex_99');
    expect(normalizeName('al')).toBeNull();
    expect(normalizeName('alex.smith')).toBeNull();
    expect(normalizeName('a'.repeat(25))).toBeNull();
  });

  it('requires sign-in', async () => {
    const t = setup();
    expect((await t.call(null, 'GET', 'me')).status).toBe(401);
  });

  it('Alex and alex claimed at the same time: one account gets the name', async () => {
    const t = setup();
    const [a, b] = await Promise.all([t.as('id-1').put('me', { name: 'Alex' }), t.as('id-2').put('me', { name: 'alex' })]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect([a, b].find((r) => r.status === 409)!.body.error).toBe('name-taken');
  });

  it('the name is fixed once claimed; the display name can change', async () => {
    const t = setup();
    const me = t.as('id-1');
    await me.put('me', { name: 'alex', displayName: 'Alex' });
    const again = await me.put('me', { name: 'someone_else', displayName: 'Alex S.' });
    expect(again.body.account).toMatchObject({ name: 'alex', displayName: 'Alex S.' });
    expect((await t.as('id-2').get('names/someone_else')).body.available).toBe(true);
  });

  it('availability is a hint; your own name counts as available to you', async () => {
    const t = setup();
    await t.as('id-1').put('me', { name: 'alex' });
    expect((await t.as('id-2').get('names/ALEX')).body).toEqual({ name: 'alex', available: false });
    expect((await t.as('id-1').get('names/alex')).body.available).toBe(true);
  });
});

describe('search and requests', () => {
  it('search finds a pasted @name, labels yourself, and never returns email or activity', async () => {
    const t = setup();
    await t.as('id-alex').put('me', { name: 'alex', displayName: 'Alex' });
    await t.as('id-maya').put('me', { name: 'maya', displayName: 'Maya' });
    const found = await t.as('id-alex').get('search', { name: '@Maya' });
    expect(found.body.result).toEqual({ name: 'maya', displayName: 'Maya', color: expect.any(Number), relationship: 'none' });
    expect((await t.as('id-alex').get('search', { name: 'alex' })).body.result.relationship).toBe('self');
    expect((await t.as('id-alex').get('search', { name: 'nobody' })).body.result).toBeNull();
  });

  it('searching requires your own account name first', async () => {
    const t = setup();
    expect((await t.as('id-x').get('search', { name: 'alex' })).body.error).toBe('no-account-name');
  });

  it('send → Requested; the recipient sees it in Received; accepting connects both', async () => {
    const t = setup();
    const alex = t.as('id-alex');
    const maya = t.as('id-maya');
    await alex.put('me', { name: 'alex' });
    await maya.put('me', { name: 'maya' });
    expect((await alex.post('requests', { name: 'maya' })).body.relationship).toBe('sent');
    expect((await alex.get('people')).body.sent.map((p: any) => p.name)).toEqual(['maya']);
    expect((await maya.get('people')).body.received.map((p: any) => p.name)).toEqual(['alex']);
    expect((await maya.post('requests/alex/accept')).body.relationship).toBe('friends');
    for (const [who, other] of [[alex, 'maya'], [maya, 'alex']] as const) {
      const people = (await who.get('people')).body;
      expect(people.friends.map((p: any) => p.name)).toEqual([other]);
      expect(people.received).toEqual([]);
      expect(people.sent).toEqual([]);
    }
  });

  it('at most one pending request per pair: a duplicate or crossing request resolves to the first', async () => {
    const t = setup();
    const alex = t.as('id-alex');
    const maya = t.as('id-maya');
    await alex.put('me', { name: 'alex' });
    await maya.put('me', { name: 'maya' });
    await alex.post('requests', { name: 'maya' });
    expect((await alex.post('requests', { name: 'maya' })).body.relationship).toBe('sent');
    expect((await maya.post('requests', { name: 'alex' })).body.relationship).toBe('received'); // "Review request"
    expect(t.store.pairs.size).toBe(1);
  });

  it('accepting twice is fine; a canceled request is no longer pending', async () => {
    const t = setup();
    const alex = t.as('id-alex');
    const maya = t.as('id-maya');
    await alex.put('me', { name: 'alex' });
    await maya.put('me', { name: 'maya' });
    await alex.post('requests', { name: 'maya' });
    await alex.del('requests/maya'); // cancel
    const late = await maya.post('requests/alex/accept');
    expect(late.status).toBe(409);
    expect(late.body).toMatchObject({ error: 'not-pending', relationship: 'none' });
    await alex.post('requests', { name: 'maya' });
    await maya.post('requests/alex/accept');
    expect((await maya.post('requests/alex/accept')).body.relationship).toBe('friends');
  });

  it('declining clears the sender\'s row quietly; asking again waits for a cooldown', async () => {
    const t = setup();
    const alex = t.as('id-alex');
    const maya = t.as('id-maya');
    await alex.put('me', { name: 'alex' });
    await maya.put('me', { name: 'maya' });
    await alex.post('requests', { name: 'maya' });
    expect((await maya.post('requests/alex/decline')).status).toBe(204);
    expect((await alex.get('people')).body.sent).toEqual([]);
    expect((await alex.get('search', { name: 'maya' })).body.result.relationship).toBe('none');
    expect((await alex.post('requests', { name: 'maya' })).body.error).toBe('cooldown');
    t.advance(REQUEST_COOLDOWN_MS + 1000);
    expect((await alex.post('requests', { name: 'maya' })).body.relationship).toBe('sent');
  });

  it('removing a friend ends the connection for both; reconnecting needs a new request', async () => {
    const { alex, maya } = await twoFriends();
    await maya.del('friends/alex');
    expect((await alex.get('people')).body.friends).toEqual([]);
    expect((await alex.get('search', { name: 'maya' })).body.result.relationship).toBe('none');
  });

  it('rate limits searches', async () => {
    const t = setup();
    const alex = t.as('id-alex');
    await alex.put('me', { name: 'alex' });
    for (let i = 0; i < 30; i++) await alex.get('search', { name: 'maya' });
    expect((await alex.get('search', { name: 'maya' })).status).toBe(429);
  });
});

describe('sharing and activity', () => {
  it('sharing starts off: nothing is stored until the owner turns it on', async () => {
    const { maya, store, iso } = await twoFriends();
    expect((await maya.get('me')).body.account.sharing).toMatchObject({ completions: false, milestones: false, titles: false });
    await maya.post('events', { id: eventId(1), kind: 'quest', questType: 'main', title: 'Run', occurredAt: iso() });
    expect(store.events.size).toBe(0);
  });

  it('one side shares completions: a new completion appears to the friend; earlier ones and titles stay private', async () => {
    const { alex, maya, iso, advance } = await twoFriends();
    const before = iso();
    advance(60_000);
    await maya.put('sharing', { completions: true });
    advance(60_000);
    await maya.post('events', { id: eventId(1), kind: 'quest', questType: 'main', title: 'Morning stretch', occurredAt: before });
    await maya.post('events', { id: eventId(2), kind: 'quest', questType: 'main', title: 'Morning stretch', occurredAt: iso() });
    const feed = (await alex.get('feed')).body.events;
    expect(feed).toHaveLength(1);
    expect(feed[0]).toMatchObject({ id: eventId(2), person: { name: 'maya', displayName: 'Maya' }, kind: 'quest', questType: 'main', cheers: 0, cheered: false });
    expect(feed[0].title).toBeUndefined();
    // Alex kept sharing off: Maya sees nothing from Alex.
    await alex.post('events', { id: eventId(3), kind: 'quest', occurredAt: iso() });
    expect((await maya.get('feed')).body.events).toEqual([]);
  });

  it('titles follow the owner\'s current choice, also on earlier events', async () => {
    const { alex, maya, iso, advance } = await twoFriends();
    await maya.put('sharing', { completions: true, titles: true });
    advance(1000);
    await maya.post('events', { id: eventId(1), kind: 'quest', questType: 'main', title: 'Morning stretch', occurredAt: iso() });
    expect((await alex.get('feed')).body.events[0].title).toBe('Morning stretch');
    await maya.put('sharing', { titles: false });
    expect((await alex.get('feed')).body.events[0].title).toBeUndefined();
  });

  it('turning a type off hides its earlier events; turning it back on starts a new window', async () => {
    const { alex, maya, iso, advance } = await twoFriends();
    await maya.put('sharing', { completions: true });
    advance(1000);
    await maya.post('events', { id: eventId(1), kind: 'quest', occurredAt: iso() });
    await maya.put('sharing', { completions: false });
    expect((await alex.get('feed')).body.events).toEqual([]);
    advance(1000);
    await maya.put('sharing', { completions: true });
    expect((await alex.get('feed')).body.events).toEqual([]);
  });

  it('activity from before the friendship stays private', async () => {
    const t = setup();
    const alex = t.as('id-alex');
    const maya = t.as('id-maya');
    await alex.put('me', { name: 'alex' });
    await maya.put('me', { name: 'maya' });
    await maya.put('sharing', { completions: true });
    t.advance(1000);
    await maya.post('events', { id: eventId(1), kind: 'quest', occurredAt: t.iso() });
    t.advance(1000);
    await alex.post('requests', { name: 'maya' });
    await maya.post('requests/alex/accept');
    expect((await alex.get('feed')).body.events).toEqual([]);
  });

  it('the same action from two devices is stored once', async () => {
    const { maya, store, iso, advance } = await twoFriends();
    await maya.put('sharing', { completions: true });
    advance(1000);
    const event = { id: eventId(1), kind: 'quest', occurredAt: iso() };
    await maya.post('events', event);
    await maya.post('events', event);
    expect(store.events.size).toBe(1);
  });

  it('one cheer per viewer per event, toggled on and off', async () => {
    const { alex, maya, iso, advance } = await twoFriends();
    await maya.put('sharing', { completions: true });
    advance(1000);
    await maya.post('events', { id: eventId(1), kind: 'quest', occurredAt: iso() });
    expect((await alex.put(`events/maya/${eventId(1)}/cheer`)).body).toEqual({ cheers: 1, cheered: true });
    expect((await alex.put(`events/maya/${eventId(1)}/cheer`)).body).toEqual({ cheers: 1, cheered: true });
    expect((await alex.get('feed')).body.events[0]).toMatchObject({ cheers: 1, cheered: true });
    expect((await alex.del(`events/maya/${eventId(1)}/cheer`)).body).toEqual({ cheers: 0, cheered: false });
  });

  it('mute hides a friend\'s activity for the viewer only; unmute restores it', async () => {
    const { alex, maya, iso, advance } = await twoFriends();
    await maya.put('sharing', { completions: true });
    advance(1000);
    await maya.post('events', { id: eventId(1), kind: 'quest', occurredAt: iso() });
    await alex.put('mutes/maya');
    expect((await alex.get('feed')).body.events).toEqual([]);
    expect((await alex.get('people')).body.friends[0]).toMatchObject({ name: 'maya', muted: true });
    await alex.del('mutes/maya');
    expect((await alex.get('feed')).body.events).toHaveLength(1);
  });

  it('removing a friend hides both sides\' activity on the next read; cheering it fails', async () => {
    const { alex, maya, iso, advance } = await twoFriends();
    await maya.put('sharing', { completions: true });
    advance(1000);
    await maya.post('events', { id: eventId(1), kind: 'quest', occurredAt: iso() });
    await alex.del('friends/maya');
    expect((await alex.get('feed')).body.events).toEqual([]);
    expect((await alex.put(`events/maya/${eventId(1)}/cheer`)).status).toBe(404);
  });

  it('a stranger can never read or cheer someone\'s activity', async () => {
    const { maya, iso, advance, as } = await twoFriends();
    await maya.put('sharing', { completions: true });
    advance(1000);
    await maya.post('events', { id: eventId(1), kind: 'quest', occurredAt: iso() });
    const sam = as('id-sam');
    await sam.put('me', { name: 'sam' });
    expect((await sam.get('feed')).body.events).toEqual([]);
    expect((await sam.put(`events/maya/${eventId(1)}/cheer`)).status).toBe(404);
  });

  it('deleting the account removes its name, connections and events', async () => {
    const { alex, maya, store, iso, advance } = await twoFriends();
    await maya.put('sharing', { completions: true });
    advance(1000);
    await maya.post('events', { id: eventId(1), kind: 'quest', occurredAt: iso() });
    expect((await maya.del('me')).status).toBe(204);
    expect(store.events.size).toBe(0);
    expect(store.names.has('maya')).toBe(false);
    expect((await alex.get('people')).body.friends).toEqual([]);
  });
});
