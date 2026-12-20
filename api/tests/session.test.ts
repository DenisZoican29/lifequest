import { describe, expect, it } from 'vitest';

import { AuthError } from '../src/auth.js';
import { createSessionHandler } from '../src/session-handler.js';
import { cleanDevice, createPasses, GRACE_MS, hashPass, IDLE_MS, passOrToken, type PassDoc, type PassStore } from '../src/sessions.js';

class FakePasses implements PassStore {
  docs = new Map<string, PassDoc>();
  async get(id: string) { return structuredClone(this.docs.get(id) ?? null); }
  async put(doc: PassDoc) { this.docs.set(doc.id, structuredClone(doc)); }
  async delete(id: string) { this.docs.delete(id); }
  async ofUser(userId: string) { return [...this.docs.values()].filter((d) => d.userId === userId).map((d) => structuredClone(d)); }
}

const DAY = 24 * 60 * 60 * 1000;

function setup() {
  const store = new FakePasses();
  let now = Date.parse('2026-12-20T09:00:00Z');
  const passes = createPasses(store, () => new Date(now));
  // "Bearer ms-<oid>" stands for a verified Microsoft access token (that check is tested in data.test.ts).
  const microsoft = async (h: string | null | undefined) => {
    const m = /^Bearer ms-(\S+)$/.exec(h ?? '');
    if (!m) throw new AuthError(401, 'Your sign-in has expired. Sign in again.');
    return m[1];
  };
  const handle = createSessionHandler({ microsoft, passes });
  const call = async (auth: string | null, method: string, path: string, body?: unknown) => {
    const res = await handle({
      method,
      path,
      headers: { get: (k) => (k.toLowerCase() === 'authorization' && auth ? `Bearer ${auth}` : null) },
      text: async () => (body === undefined ? '' : JSON.stringify(body)),
    });
    return { status: res.status, body: res.jsonBody as Record<string, any> };
  };
  const start = async (user = 'user-a', device = 'iPhone · Safari') => {
    const res = await call(`ms-${user}`, 'POST', 'start', { device });
    expect(res.status).toBe(201);
    return res.body.pass as string;
  };
  const verify = passOrToken(passes, microsoft);
  return { store, passes, call, start, verify, advance: (ms: number) => (now += ms) };
}

describe('sign-in passes', () => {
  it('a Microsoft sign-in gets a pass; only its hash is stored', async () => {
    const { store, call } = setup();
    const res = await call('ms-user-a', 'POST', 'start', { device: 'iPhone · Safari' });
    expect(res.status).toBe(201);
    expect(res.body.pass).toMatch(/^lqs_[A-Za-z0-9_-]{43}$/);
    expect(res.body.expiresAt).toBe('2027-03-20T09:00:00.000Z');
    const [doc] = store.docs.values();
    expect(doc!.id).toBe(hashPass(res.body.pass));
    expect(JSON.stringify(doc)).not.toContain(res.body.pass);
    expect(doc).toMatchObject({ userId: 'user-a', device: 'iPhone · Safari' });
    expect(doc!.ttl).toBeGreaterThan(IDLE_MS / 1000);
  });

  it('start needs a Microsoft token, not a pass or nothing', async () => {
    const { call, start } = setup();
    const pass = await start();
    expect((await call(pass, 'POST', 'start')).status).toBe(401);
    expect((await call(null, 'POST', 'start')).status).toBe(401);
  });

  it('data and friends calls accept a working pass and still accept Microsoft tokens', async () => {
    const { verify, start } = setup();
    const pass = await start();
    expect(await verify(`Bearer ${pass}`)).toBe('user-a');
    expect(await verify('Bearer ms-user-b')).toBe('user-b');
    await expect(verify('Bearer lqs_made-up')).rejects.toMatchObject({ status: 401 });
  });

  it('a pass not used for 90 days stops working', async () => {
    const { verify, start, advance } = setup();
    const pass = await start();
    advance(IDLE_MS - 1000);
    expect(await verify(`Bearer ${pass}`)).toBe('user-a');
    advance(2000);
    await expect(verify(`Bearer ${pass}`)).rejects.toMatchObject({ status: 401 });
  });

  it('renewing gives a new 90 days; the old pass works for an hour more', async () => {
    const { call, verify, start, advance } = setup();
    const old = await start();
    advance(30 * DAY);
    const res = await call(old, 'POST', 'renew');
    expect(res.status).toBe(200);
    const fresh = res.body.pass as string;
    expect(fresh).not.toBe(old);
    expect(res.body.expiresAt).toBe(new Date(Date.parse('2026-12-20T09:00:00Z') + 30 * DAY + IDLE_MS).toISOString());
    expect(await verify(`Bearer ${old}`)).toBe('user-a');
    advance(GRACE_MS + 1000);
    await expect(verify(`Bearer ${old}`)).rejects.toMatchObject({ status: 401 });
    expect(await verify(`Bearer ${fresh}`)).toBe('user-a');
  });

  it('however often it is renewed, a sign-in ends after one year', async () => {
    const { call, verify, start, advance } = setup();
    let pass = await start();
    for (let day = 0; day < 364; day += 7) {
      advance(7 * DAY);
      const res = await call(pass, 'POST', 'renew');
      if (res.status !== 200) break;
      pass = res.body.pass;
    }
    advance(14 * DAY);
    await expect(verify(`Bearer ${pass}`)).rejects.toMatchObject({ status: 401 });
    expect((await call(pass, 'POST', 'renew')).status).toBe(401);
  });

  it('signing out stops this device only, including passes still in their grace time', async () => {
    const { call, verify, start } = setup();
    const phone = await start('user-a', 'iPhone');
    const laptop = await start('user-a', 'Windows · Chrome');
    const renewed = (await call(phone, 'POST', 'renew')).body.pass as string;
    expect((await call(renewed, 'POST', 'end')).status).toBe(204);
    await expect(verify(`Bearer ${phone}`)).rejects.toMatchObject({ status: 401 });
    await expect(verify(`Bearer ${renewed}`)).rejects.toMatchObject({ status: 401 });
    expect(await verify(`Bearer ${laptop}`)).toBe('user-a');
    // Signing out again (or with a dead pass) still succeeds.
    expect((await call(renewed, 'POST', 'end')).status).toBe(204);
  });

  it('lists signed-in devices, this one first, and signs one or all out', async () => {
    const { call, verify, start, advance } = setup();
    const phone = await start('user-a', 'iPhone · Safari');
    advance(1000);
    const laptop = await start('user-a', 'Windows · Chrome');
    const other = await start('user-b', 'Mac · Safari');
    // A renewal still in its grace time is not a second device.
    await call(phone, 'POST', 'renew');

    const list = await call(laptop, 'GET', 'devices');
    expect(list.status).toBe(200);
    expect(list.body.devices.map((d: any) => [d.device, d.current])).toEqual([['Windows · Chrome', true], ['iPhone · Safari', false]]);

    const phoneId = list.body.devices[1].id;
    expect((await call(laptop, 'DELETE', `devices/${phoneId}`)).status).toBe(204);
    await expect(verify(`Bearer ${phone}`)).rejects.toMatchObject({ status: 401 });
    expect(await verify(`Bearer ${laptop}`)).toBe('user-a');

    // Someone else's device ID does nothing to them.
    const otherId = (await call(other, 'GET', 'devices')).body.devices[0].id;
    await call(laptop, 'DELETE', `devices/${otherId}`);
    expect(await verify(`Bearer ${other}`)).toBe('user-b');

    expect((await call(laptop, 'POST', 'end-all')).status).toBe(204);
    await expect(verify(`Bearer ${laptop}`)).rejects.toMatchObject({ status: 401 });
    expect(await verify(`Bearer ${other}`)).toBe('user-b');
  });

  it('calls that need a pass refuse a missing or dead one', async () => {
    const { call } = setup();
    for (const [method, path] of [['POST', 'renew'], ['POST', 'end-all'], ['GET', 'devices'], ['DELETE', 'devices/x']] as const) {
      expect((await call(null, method, path)).status).toBe(401);
      expect((await call('lqs_nope', method, path)).status).toBe(401);
    }
    expect((await call(null, 'GET', 'nothing')).status).toBe(404);
  });

  it('device names are cleaned and kept short', () => {
    expect(cleanDevice('  iPhone\n· Safari ')).toBe('iPhone· Safari');
    expect(cleanDevice('x'.repeat(200))).toHaveLength(60);
    expect(cleanDevice(42)).toBe('Unknown device');
  });
});
