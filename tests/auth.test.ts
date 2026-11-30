import { describe, expect, it } from 'vitest';

import { accountFrom, Auth, type Tokens } from '../src/sync/auth';
import { MemoryKeyValue } from '../src/sync/key-value';

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (claims: Record<string, unknown>) => `${b64url({ alg: 'RS256' })}.${b64url(claims)}.sig`;

const T0 = Date.parse('2026-12-01T10:00:00Z');
const tokens = (n: number, extra: Partial<Tokens> = {}): Tokens => ({
  accessToken: jwt({ oid: 'user-1', n }),
  idToken: jwt({ oid: 'user-1', email: 'me@example.com', name: 'Me' }),
  refreshToken: `refresh-${n}`,
  expiresIn: 3600,
  issuedAt: 0,
  ...extra,
});

function setup(refresh: (rt: string) => Promise<Tokens>) {
  let now = T0;
  const storage = new MemoryKeyValue();
  const calls: string[] = [];
  const auth = new Auth(storage, async (rt) => {
    calls.push(rt);
    return refresh(rt);
  }, () => now);
  return { auth, storage, calls, advance: (ms: number) => (now += ms), at: () => now };
}

describe('sign-in session', () => {
  it('reads who signed in from the ID token; the user ID is the oid', () => {
    expect(accountFrom(tokens(1))).toEqual({ userId: 'user-1', email: 'me@example.com', name: 'Me' });
  });

  it('hands out the stored token while it is fresh', async () => {
    const { auth, calls } = setup(async () => tokens(2));
    await auth.signIn({ ...tokens(1), issuedAt: T0 / 1000 });
    expect(await auth.getAccessToken()).toBe(tokens(1).accessToken);
    expect(calls).toEqual([]);
  });

  it('refreshes shortly before expiry, keeps the rotated refresh token, and survives a restart', async () => {
    const { auth, storage, calls, advance, at } = setup(async () => ({ ...tokens(2), idToken: undefined, issuedAt: at() / 1000 }));
    await auth.signIn({ ...tokens(1), issuedAt: T0 / 1000 });
    advance(59 * 60_000);
    expect(await auth.getAccessToken()).toBe(tokens(2).accessToken);
    expect(calls).toEqual(['refresh-1']);
    // A new Auth on the same storage (app restart) uses the rotated refresh token next time.
    const restarted = new Auth(storage, async (rt) => {
      calls.push(rt);
      return tokens(3);
    }, () => at() + 2 * 3600_000);
    expect(await restarted.account()).toMatchObject({ userId: 'user-1', email: 'me@example.com' });
    await restarted.getAccessToken();
    expect(calls).toEqual(['refresh-1', 'refresh-2']);
  });

  it('two syncs asking at once share one refresh', async () => {
    const { auth, calls, advance } = setup(async () => tokens(2));
    await auth.signIn({ ...tokens(1), issuedAt: T0 / 1000 });
    advance(2 * 3600_000);
    await Promise.all([auth.getAccessToken(), auth.getAccessToken()]);
    expect(calls).toHaveLength(1);
  });

  it('a refused refresh means signing in again; the session stays until then', async () => {
    const { auth, advance } = setup(async () => {
      throw Object.assign(new Error('expired'), { code: 'invalid_grant' });
    });
    await auth.signIn({ ...tokens(1), issuedAt: T0 / 1000 });
    advance(25 * 3600_000);
    await expect(auth.getAccessToken()).rejects.toMatchObject({ code: 'auth' });
    expect(await auth.account()).toMatchObject({ userId: 'user-1' });
  });

  it('no network while refreshing is a temporary problem, not a sign-out', async () => {
    const { auth, advance } = setup(async () => {
      throw new TypeError('fetch failed');
    });
    await auth.signIn({ ...tokens(1), issuedAt: T0 / 1000 });
    advance(2 * 3600_000);
    await expect(auth.getAccessToken()).rejects.toMatchObject({ code: 'network' });
  });

  it('after signing out there is no token to hand out', async () => {
    const { auth, storage } = setup(async () => tokens(2));
    await auth.signIn({ ...tokens(1), issuedAt: T0 / 1000 });
    await auth.signOut();
    await expect(auth.getAccessToken()).rejects.toMatchObject({ code: 'auth' });
    expect(await storage.get('session')).toBeUndefined();
  });
});
