import type { KeyValueStore } from './key-value';
import { SyncError } from './remote';
import type { SessionApi, SignedInDevice } from './session-api';

/** Who is signed in. `userId` is the token's `oid`, the same ID the API keys the cloud copy on. */
export interface Account {
  userId: string;
  email?: string;
  name?: string;
}

/** What the token endpoint returns (the fields of expo-auth-session's `TokenResponse` we use). */
export interface Tokens {
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
  /** Seconds. */
  expiresIn?: number;
  /** Seconds since 1970. */
  issuedAt?: number;
}

/** The signed-in session: a LifeQuest pass (docs/spec-azure-sync.md §3a). */
interface Session {
  pass: string;
  /** Milliseconds since 1970: when this pass was handed out (the last renewal). */
  issuedAt: number;
  /** Milliseconds since 1970. */
  expiresAt: number;
  account: Account;
}

/** How sessions were stored before passes (Microsoft tokens). Upgraded on first use. */
interface OldSession {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  account: Account;
}

const KEY = 'session';
/** Renew the pass when it is this old, so 90 days without use is counted from the last use. */
export const RENEW_AFTER_MS = 24 * 60 * 60_000;
/** An old Microsoft token this close to its expiry is refreshed before it is swapped for a pass. */
const EARLY_MS = 2 * 60_000;

const EXPIRED = 'Your sign-in has expired. Sign in again to keep syncing.';
const isPass = (s: Session | OldSession): s is Session => typeof (s as Session).pass === 'string';

/** Reads a JWT's claims. Only for display and IDs here: the API is what verifies tokens. */
export function decodeJwt(token: string): Record<string, unknown> {
  const part = token.split('.')[1];
  if (!part) throw new Error('not a JWT');
  const b64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
}

export function accountFrom(tokens: Tokens): Account {
  const id = tokens.idToken ? decodeJwt(tokens.idToken) : {};
  const access = decodeJwt(tokens.accessToken);
  const userId = (id.oid ?? access.oid) as string | undefined;
  if (!userId) throw new SyncError('auth', "This sign-in didn't say who you are. Try again.");
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  return { userId, email: str(id.email) ?? str(id.preferred_username), name: str(id.name) };
}

export interface AuthDeps {
  api: SessionApi;
  /** "iPhone · Safari": shown in the list of signed-in devices. */
  device: string;
  /** Refreshes an old Microsoft token, only to upgrade a session stored before passes. */
  refresh?: (refreshToken: string) => Promise<Tokens>;
  now?: () => number;
}

/**
 * The signed-in session, kept only on this device in the sync storage. One email sign-in is swapped
 * for a LifeQuest pass, which lasts 90 days from its last use (at most a year). The pass is renewed
 * about once a day. When it no longer works, calls throw `SyncError('auth')`, which pauses sync and
 * shows "Sign in again" (FR-S5).
 */
export class Auth {
  private session?: Session | OldSession | null;
  private pending?: Promise<string>;
  private readonly now: () => number;

  constructor(
    private readonly storage: KeyValueStore,
    private readonly deps: AuthDeps,
  ) {
    this.now = deps.now ?? (() => Date.now());
  }

  private async load(): Promise<Session | OldSession | null> {
    if (this.session === undefined) this.session = (await this.storage.get<Session | OldSession>(KEY)) ?? null;
    return this.session;
  }

  private async save(session: Session): Promise<Session> {
    this.session = session;
    await this.storage.set(KEY, session);
    return session;
  }

  private async passFor(accessToken: string, account: Account): Promise<Session> {
    const { pass, expiresAt } = await this.deps.api.start(accessToken, this.deps.device);
    return { pass, issuedAt: this.now(), expiresAt: Date.parse(expiresAt), account };
  }

  async account(): Promise<Account | undefined> {
    return (await this.load())?.account;
  }

  /** After an email sign-in: swaps its tokens for a pass, stores it, and returns who signed in. */
  async signIn(tokens: Tokens): Promise<Account> {
    const account = accountFrom(tokens);
    const previous = await this.load().catch(() => null);
    const session = await this.passFor(tokens.accessToken, account);
    await this.save(session);
    this.pending = undefined;
    // Signing in again on this device replaces its entry in the list of signed-in devices.
    if (previous && isPass(previous)) void this.deps.api.end(previous.pass).catch(() => undefined);
    return account;
  }

  /** Forgets the sign-in here and tells the server the pass is done. Never fails. */
  async signOut(): Promise<void> {
    const session = await this.load().catch(() => null);
    this.session = null;
    this.pending = undefined;
    await this.storage.remove(KEY);
    if (session && isPass(session)) await this.deps.api.end(session.pass).catch(() => undefined);
  }

  /** The pass to send with each call. Named for what callers used before passes. */
  getAccessToken(): Promise<string> {
    return (this.pending ??= this.fresh().finally(() => (this.pending = undefined)));
  }

  private async fresh(): Promise<string> {
    let session = await this.load();
    if (!session) throw new SyncError('auth', 'Sign in to sync.');
    if (!isPass(session)) session = await this.upgrade(session);
    if (session.expiresAt <= this.now()) throw new SyncError('auth', EXPIRED);
    if (this.now() - session.issuedAt < RENEW_AFTER_MS) return session.pass;

    // Another tab may have renewed it already; its pass is in the shared storage.
    const stored = await this.storage.get<Session | OldSession>(KEY);
    if (stored && isPass(stored) && stored.issuedAt > session.issuedAt) {
      this.session = session = stored;
      if (this.now() - session.issuedAt < RENEW_AFTER_MS) return session.pass;
    }
    const before = session;
    let renewed;
    try {
      renewed = await this.deps.api.renew(before.pass);
    } catch (e) {
      // The server says the pass is done (signed out elsewhere): sign in again.
      if (e instanceof SyncError && e.code === 'auth') throw e;
      // Offline or a server problem: the current pass still works until it expires.
      return before.pass;
    }
    // Signed out (or in as someone else) while renewing: drop the result.
    if (this.session !== before) throw new SyncError('auth', 'Sign in to sync.');
    return (await this.save({ ...before, pass: renewed.pass, issuedAt: this.now(), expiresAt: Date.parse(renewed.expiresAt) })).pass;
  }

  /** A session stored before passes: swap its Microsoft token for a pass, so nobody has to sign in again. */
  private async upgrade(old: OldSession): Promise<Session> {
    let accessToken = old.accessToken;
    if (old.expiresAt - EARLY_MS <= this.now()) {
      if (!old.refreshToken || !this.deps.refresh) throw new SyncError('auth', EXPIRED);
      try {
        accessToken = (await this.deps.refresh(old.refreshToken)).accessToken;
      } catch (e) {
        // The sign-in service answered with an OAuth error (e.g. invalid_grant): the sign-in is over.
        if (typeof (e as { code?: unknown })?.code === 'string') throw new SyncError('auth', EXPIRED);
        throw new SyncError('network', "Couldn't reach the sign-in service. Check your connection.");
      }
    }
    const session = await this.passFor(accessToken, old.account);
    if (this.session !== old) throw new SyncError('auth', 'Sign in to sync.');
    return this.save(session);
  }

  /** Devices signed in to this account (Settings). */
  async devices(): Promise<SignedInDevice[]> {
    return this.deps.api.devices(await this.getAccessToken());
  }

  /** Signs another device out. */
  async signOutDevice(id: string): Promise<void> {
    await this.deps.api.endDevice(await this.getAccessToken(), id);
  }

  /** Signs every device out on the server, then forgets the sign-in here. */
  async signOutEverywhere(): Promise<void> {
    await this.deps.api.endAll(await this.getAccessToken());
    await this.signOut();
  }
}
