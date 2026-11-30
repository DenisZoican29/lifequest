import type { KeyValueStore } from './key-value';
import { SyncError } from './remote';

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

interface Session {
  accessToken: string;
  refreshToken?: string;
  /** Milliseconds since 1970. */
  expiresAt: number;
  account: Account;
}

const KEY = 'session';
/** Refresh a little before expiry, so a token never runs out in the middle of a sync. */
const EARLY_MS = 2 * 60_000;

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

/**
 * The signed-in session (addendum A6 §3), kept only on this device in the sync storage. Hands out
 * access tokens, refreshing them when they are about to expire. When refreshing is no longer
 * possible it throws `SyncError('auth')`, which pauses sync and shows "Sign in again" (FR-S5).
 */
export class Auth {
  private session?: Session | null;
  private refreshing?: Promise<string>;

  constructor(
    private readonly storage: KeyValueStore,
    private readonly refresh: (refreshToken: string) => Promise<Tokens>,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private async load(): Promise<Session | null> {
    if (this.session === undefined) this.session = (await this.storage.get<Session>(KEY)) ?? null;
    return this.session;
  }

  private toSession(tokens: Tokens, previous?: Session): Session {
    const issued = tokens.issuedAt ? tokens.issuedAt * 1000 : this.now();
    return {
      accessToken: tokens.accessToken,
      // Refresh tokens rotate; keep the old one only if the response didn't include a new one.
      refreshToken: tokens.refreshToken ?? previous?.refreshToken,
      expiresAt: issued + (tokens.expiresIn ?? 3600) * 1000,
      account: tokens.idToken || !previous ? accountFrom(tokens) : previous.account,
    };
  }

  async account(): Promise<Account | undefined> {
    return (await this.load())?.account;
  }

  /** Stores the tokens from a completed sign-in and returns who signed in. */
  async signIn(tokens: Tokens): Promise<Account> {
    const session = this.toSession(tokens);
    this.session = session;
    await this.storage.set(KEY, session);
    return session.account;
  }

  async signOut(): Promise<void> {
    this.session = null;
    this.refreshing = undefined;
    await this.storage.remove(KEY);
  }

  getAccessToken(): Promise<string> {
    return (this.refreshing ??= this.fresh().finally(() => (this.refreshing = undefined)));
  }

  private async fresh(): Promise<string> {
    const session = await this.load();
    if (!session) throw new SyncError('auth', 'Sign in to sync.');
    if (session.expiresAt - EARLY_MS > this.now()) return session.accessToken;
    if (!session.refreshToken) throw new SyncError('auth', 'Your sign-in has expired. Sign in again to keep syncing.');
    let tokens: Tokens;
    try {
      tokens = await this.refresh(session.refreshToken);
    } catch (e) {
      // The sign-in service answered with an OAuth error (e.g. invalid_grant): the sign-in is over.
      // Anything else (no network) is temporary, and the session is kept for the next try.
      if (typeof (e as { code?: unknown })?.code === 'string') {
        throw new SyncError('auth', 'Your sign-in has expired. Sign in again to keep syncing.');
      }
      throw new SyncError('network', "Couldn't reach the sign-in service. Check your connection.");
    }
    // Signed out (or signed in as someone else) while the refresh was running: drop its result.
    if (this.session !== session) throw new SyncError('auth', 'Sign in to sync.');
    const next = this.toSession(tokens, session);
    this.session = next;
    await this.storage.set(KEY, next);
    return next.accessToken;
  }
}
