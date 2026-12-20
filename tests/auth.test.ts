import { describe, expect, it } from 'vitest';

import { accountFrom, Auth, RENEW_AFTER_MS, type Tokens } from '../src/sync/auth';
import { MemoryKeyValue } from '../src/sync/key-value';
import { SyncError } from '../src/sync/remote';
import type { Pass, SessionApi } from '../src/sync/session-api';

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (claims: Record<string, unknown>) => `${b64url({ alg: 'RS256' })}.${b64url(claims)}.sig`;

const T0 = Date.parse('2026-12-20T10:00:00Z');
const DAY = 24 * 3600_000;
const tokens = (n: number, extra: Partial<Tokens> = {}): Tokens => ({
  accessToken: jwt({ oid: 'user-1', n }),
  idToken: jwt({ oid: 'user-1', email: 'me@example.com', name: 'Me' }),
  refreshToken: `refresh-${n}`,
  expiresIn: 3600,
  issuedAt: T0 / 1000,
  ...extra,
});

/** Server stand-in: passes `pass-1`, `pass-2`… that last 90 days from when they are handed out. */
function fakeApi(at: () => number) {
  let n = 0;
  const live = new Set<string>();
  const calls: string[] = [];
  let offline = false;
  const issue = (): Pass => {
    const pass = `pass-${++n}`;
    live.add(pass);
    return { pass, expiresAt: new Date(at() + 90 * DAY).toISOString() };
  };
  const need = (pass: string) => {
    if (offline) throw new SyncError('network', 'offline');
    if (!live.has(pass)) throw new SyncError('auth', 'expired');
  };
  const api: SessionApi = {
    async start(accessToken, device) {
      calls.push(`start ${decodeJwtN(accessToken)} ${device}`);
      if (offline) throw new SyncError('network', 'offline');
      return issue();
    },
    async renew(pass) {
      calls.push(`renew ${pass}`);
      need(pass);
      return issue();
    },
    async end(pass) {
      calls.push(`end ${pass}`);
      if (offline) throw new SyncError('network', 'offline');
      live.delete(pass);
    },
    async endAll(pass) {
      calls.push(`end-all ${pass}`);
      need(pass);
      live.clear();
    },
    async devices(pass) {
      need(pass);
      return [];
    },
    async endDevice(pass) {
      need(pass);
    },
  };
  return { api, calls, live, setOffline: (v: boolean) => (offline = v) };
}

function decodeJwtN(token: string) {
  return JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()).n;
}

function setup(refresh?: (rt: string) => Promise<Tokens>) {
  let now = T0;
  const at = () => now;
  const storage = new MemoryKeyValue();
  const server = fakeApi(at);
  const make = () => new Auth(storage, { api: server.api, device: 'iPhone · Safari', refresh, now: at });
  return { auth: make(), make, storage, server, advance: (ms: number) => (now += ms), at };
}

describe('sign-in session', () => {
  it('reads who signed in from the ID token; the user ID is the oid', () => {
    expect(accountFrom(tokens(1))).toEqual({ userId: 'user-1', email: 'me@example.com', name: 'Me' });
  });

  it('an email sign-in is swapped for a pass; the Microsoft tokens are not kept', async () => {
    const { auth, storage, server } = setup();
    expect(await auth.signIn(tokens(1))).toMatchObject({ userId: 'user-1', email: 'me@example.com' });
    expect(server.calls).toEqual(['start 1 iPhone · Safari']);
    expect(await auth.getAccessToken()).toBe('pass-1');
    const stored = JSON.stringify(await storage.get('session'));
    expect(stored).toContain('pass-1');
    expect(stored).not.toContain('refresh-1');
    expect(stored).not.toContain(tokens(1).accessToken);
  });

  it('if the server cannot hand out a pass, nothing is stored', async () => {
    const { auth, storage, server } = setup();
    server.setOffline(true);
    await expect(auth.signIn(tokens(1))).rejects.toMatchObject({ code: 'network' });
    expect(await storage.get('session')).toBeUndefined();
  });

  it('stays signed in past 24 hours, renewing the pass about once a day, also after a restart', async () => {
    const { auth, make, server, advance } = setup();
    await auth.signIn(tokens(1));
    advance(RENEW_AFTER_MS - 60_000);
    expect(await auth.getAccessToken()).toBe('pass-1');
    advance(2 * 60_000);
    expect(await auth.getAccessToken()).toBe('pass-2');
    advance(30 * DAY);
    const restarted = make();
    expect(await restarted.account()).toMatchObject({ userId: 'user-1' });
    expect(await restarted.getAccessToken()).toBe('pass-3');
    expect(server.calls.filter((c) => c.startsWith('renew'))).toEqual(['renew pass-1', 'renew pass-2']);
  });

  it('two syncs asking at once share one renewal', async () => {
    const { auth, server, advance } = setup();
    await auth.signIn(tokens(1));
    advance(2 * DAY);
    const [a, b] = await Promise.all([auth.getAccessToken(), auth.getAccessToken()]);
    expect(a).toBe(b);
    expect(server.calls.filter((c) => c.startsWith('renew'))).toHaveLength(1);
  });

  it('uses a pass another tab already renewed instead of renewing again', async () => {
    const { auth, make, server, advance } = setup();
    await auth.signIn(tokens(1));
    const otherTab = make();
    await otherTab.account();
    advance(2 * DAY);
    expect(await auth.getAccessToken()).toBe('pass-2');
    expect(await otherTab.getAccessToken()).toBe('pass-2');
    expect(server.calls.filter((c) => c.startsWith('renew'))).toHaveLength(1);
  });

  it('offline while renewing keeps using the current pass', async () => {
    const { auth, server, advance } = setup();
    await auth.signIn(tokens(1));
    advance(2 * DAY);
    server.setOffline(true);
    expect(await auth.getAccessToken()).toBe('pass-1');
  });

  it('a pass the server no longer accepts means signing in again; the account stays shown until then', async () => {
    const { auth, server, advance } = setup();
    await auth.signIn(tokens(1));
    server.live.clear();
    advance(2 * DAY);
    await expect(auth.getAccessToken()).rejects.toMatchObject({ code: 'auth' });
    expect(await auth.account()).toMatchObject({ userId: 'user-1' });
  });

  it('a pass past its expiry is not sent', async () => {
    const { auth, advance } = setup();
    await auth.signIn(tokens(1));
    advance(91 * DAY);
    await expect(auth.getAccessToken()).rejects.toMatchObject({ code: 'auth' });
  });

  it('signing out forgets the pass and ends it on the server, even when offline', async () => {
    const { auth, storage, server } = setup();
    await auth.signIn(tokens(1));
    await auth.signOut();
    expect(server.calls).toContain('end pass-1');
    expect(server.live.has('pass-1')).toBe(false);
    await expect(auth.getAccessToken()).rejects.toMatchObject({ code: 'auth' });
    expect(await storage.get('session')).toBeUndefined();

    await auth.signIn(tokens(2));
    server.setOffline(true);
    await expect(auth.signOut()).resolves.toBeUndefined();
    expect(await storage.get('session')).toBeUndefined();
  });

  it('sign out everywhere ends all passes, then forgets this one', async () => {
    const { auth, storage, server } = setup();
    await auth.signIn(tokens(1));
    await auth.signOutEverywhere();
    expect(server.calls).toContain('end-all pass-1');
    expect(server.live.size).toBe(0);
    expect(await storage.get('session')).toBeUndefined();
  });

  it('sign out everywhere changes nothing when offline', async () => {
    const { auth, server } = setup();
    await auth.signIn(tokens(1));
    server.setOffline(true);
    await expect(auth.signOutEverywhere()).rejects.toMatchObject({ code: 'network' });
    server.setOffline(false);
    expect(await auth.getAccessToken()).toBe('pass-1');
  });

  describe('a sign-in stored before passes', () => {
    const old = (expiresAt: number, refreshToken?: string) => ({
      accessToken: tokens(1).accessToken,
      refreshToken,
      expiresAt,
      account: { userId: 'user-1', email: 'me@example.com' },
    });

    it('swaps a still-valid Microsoft token for a pass, without a new email code', async () => {
      const { make, storage, server } = setup();
      await storage.set('session', old(T0 + 30 * 60_000));
      const auth = make();
      expect(await auth.getAccessToken()).toBe('pass-1');
      expect(server.calls).toEqual(['start 1 iPhone · Safari']);
      expect(await storage.get('session')).toMatchObject({ pass: 'pass-1', account: { email: 'me@example.com' } });
    });

    it('refreshes an expired Microsoft token first', async () => {
      const refreshed: string[] = [];
      const { make, storage, server } = setup(async (rt) => {
        refreshed.push(rt);
        return tokens(2);
      });
      await storage.set('session', old(T0 - 1000, 'refresh-1'));
      expect(await make().getAccessToken()).toBe('pass-1');
      expect(refreshed).toEqual(['refresh-1']);
      expect(server.calls).toEqual(['start 2 iPhone · Safari']);
    });

    it('a refused refresh means signing in again; no network is temporary', async () => {
      const refused = setup(async () => {
        throw Object.assign(new Error('expired'), { code: 'invalid_grant' });
      });
      await refused.storage.set('session', old(T0 - 1000, 'refresh-1'));
      await expect(refused.make().getAccessToken()).rejects.toMatchObject({ code: 'auth' });

      const offline = setup(async () => {
        throw new TypeError('fetch failed');
      });
      await offline.storage.set('session', old(T0 - 1000, 'refresh-1'));
      await expect(offline.make().getAccessToken()).rejects.toMatchObject({ code: 'network' });
    });
  });
});
