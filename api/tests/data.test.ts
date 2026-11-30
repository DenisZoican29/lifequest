import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWTPayload } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';

import { createVerifier } from '../src/auth.js';
import { createHandler, HISTORY_TTL_SECONDS, MAX_BYTES, type ApiRequest } from '../src/handler.js';
import { PreconditionFailed, type Current, type DataStore, type SaveCondition } from '../src/store.js';

const TENANT = '146a9cf7-e836-49b9-a062-8807d618194c';
const CLIENT = '3612bcfa-f5ad-4ea7-9837-2fb25ef0b6ce';
const ISSUER = `https://${TENANT}.ciamlogin.com/${TENANT}/v2.0`;
const RULES = { issuer: ISSUER, audience: CLIENT, tenantId: TENANT, scope: 'data.readwrite' };

/** Cosmos stand-in with the same rules: ETags change on every save, stale If-Match is refused. */
class FakeStore implements DataStore {
  current = new Map<string, Current>();
  history = new Map<string, { at: string; file: unknown; ttl: number }[]>();
  private n = 0;

  async read(userId: string) {
    const c = this.current.get(userId);
    return c ? structuredClone(c) : null;
  }
  async save(userId: string, file: unknown, historyAt: string | undefined, condition: SaveCondition) {
    const existing = this.current.get(userId);
    if ('create' in condition ? existing : existing?.version !== condition.ifMatch) throw new PreconditionFailed();
    const version = `"etag-${++this.n}"`;
    this.current.set(userId, { version, file: structuredClone(file), historyAt });
    return version;
  }
  async addHistory(userId: string, file: unknown, at: string, ttl: number) {
    this.history.set(userId, [...(this.history.get(userId) ?? []), { at, file, ttl }]);
  }
  async remove(userId: string) {
    this.current.delete(userId);
    this.history.delete(userId);
  }
}

let privateKey: CryptoKey;
let otherKey: CryptoKey;
let keys: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey;
  otherKey = (await generateKeyPair('RS256')).privateKey;
  keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' }] });
});

async function token(claims: JWTPayload = {}, opts: { key?: CryptoKey; expiresAt?: string | number } = {}) {
  return new SignJWT({ tid: TENANT, scp: 'data.readwrite', oid: 'user-a', ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(ISSUER)
    .setAudience(CLIENT)
    .setIssuedAt()
    .setExpirationTime(opts.expiresAt ?? '1h')
    .sign(opts.key ?? privateKey);
}

function request(method: string, headers: Record<string, string> = {}, body?: unknown): ApiRequest {
  const h = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    method,
    headers: { get: (name) => h.get(name.toLowerCase()) ?? null },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body ?? null)),
  };
}

const syncFile = (titles: string[] = ['Run'], device = 'iPhone') => ({
  format: 'lifequest-sync',
  version: 1,
  savedAt: new Date().toISOString(),
  device,
  data: { tasks: titles.map((title, i) => ({ id: `t${i}`, title })) },
});

function setup(start = Date.parse('2026-12-01T10:00:00Z')) {
  const store = new FakeStore();
  let now = start;
  const handle = createHandler({ verify: createVerifier(RULES, keys), store, now: () => new Date(now) });
  const as = async (oid = 'user-a') => ({ Authorization: `Bearer ${await token({ oid })}` });
  return {
    store,
    handle,
    as,
    advance: (ms: number) => (now += ms),
    async firstSave(oid = 'user-a', file = syncFile()) {
      const res = await handle(request('PUT', { ...(await as(oid)), 'If-None-Match': '*' }, file));
      return (res.jsonBody as { version: string }).version;
    },
  };
}

describe('token check', () => {
  it('refuses a request without a token', async () => {
    const { handle } = setup();
    const res = await handle(request('GET'));
    expect(res.status).toBe(401);
    expect(res.headers['WWW-Authenticate']).toBe('Bearer');
  });

  it('refuses a token signed by someone else', async () => {
    const { handle } = setup();
    const res = await handle(request('GET', { Authorization: `Bearer ${await token({}, { key: otherKey })}` }));
    expect(res.status).toBe(401);
  });

  it('refuses an expired token', async () => {
    const { handle } = setup();
    const res = await handle(request('GET', { Authorization: `Bearer ${await token({}, { expiresAt: Math.floor(Date.now() / 1000) - 600 })}` }));
    expect(res.status).toBe(401);
  });

  it('refuses a token for another app, issuer or tenant', async () => {
    const { handle } = setup();
    const forOtherApp = await new SignJWT({ tid: TENANT, scp: 'data.readwrite', oid: 'user-a' })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(ISSUER).setAudience('some-other-app').setExpirationTime('1h').sign(privateKey);
    const fromOtherIssuer = await new SignJWT({ tid: TENANT, scp: 'data.readwrite', oid: 'user-a' })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer('https://evil.example/v2.0').setAudience(CLIENT).setExpirationTime('1h').sign(privateKey);
    for (const t of [forOtherApp, fromOtherIssuer, await token({ tid: 'another-tenant' })]) {
      expect((await handle(request('GET', { Authorization: `Bearer ${t}` }))).status).toBe(401);
    }
  });

  it('answers 403 when the token lacks the data.readwrite scope', async () => {
    const { handle } = setup();
    const res = await handle(request('GET', { Authorization: `Bearer ${await token({ scp: 'openid profile' })}` }));
    expect(res.status).toBe(403);
  });

  it('answers 503, not 401, when the signing keys cannot be fetched', async () => {
    const handle = createHandler({
      verify: createVerifier(RULES, async () => {
        throw new TypeError('fetch failed');
      }),
      store: new FakeStore(),
    });
    const res = await handle(request('GET', { Authorization: `Bearer ${await token()}` }));
    expect(res.status).toBe(503);
  });
});

describe('/api/data', () => {
  it('404 before the first save, then the saved copy with its version', async () => {
    const { handle, as, firstSave } = setup();
    expect((await handle(request('GET', await as()))).status).toBe(404);
    const version = await firstSave();
    const res = await handle(request('GET', await as()));
    expect(res.status).toBe(200);
    expect(res.jsonBody).toMatchObject({ version, data: { format: 'lifequest-sync', data: { tasks: [{ title: 'Run' }] } } });
    expect(res.headers['Cache-Control']).toBe('no-store');
  });

  it('a save with the current version succeeds and returns the new one', async () => {
    const { handle, as, firstSave } = setup();
    const v1 = await firstSave();
    const res = await handle(request('PUT', { ...(await as()), 'If-Match': v1 }, syncFile(['Run', 'Read'])));
    expect(res.status).toBe(200);
    const v2 = (res.jsonBody as { version: string }).version;
    expect(v2).not.toBe(v1);
  });

  it('412 when another device saved in between', async () => {
    const { handle, as, firstSave } = setup();
    const v1 = await firstSave();
    await handle(request('PUT', { ...(await as()), 'If-Match': v1 }, syncFile(['From laptop'], 'Windows')));
    const stale = await handle(request('PUT', { ...(await as()), 'If-Match': v1 }, syncFile(['From phone'])));
    expect(stale.status).toBe(412);
    const res = await handle(request('GET', await as()));
    expect(res.jsonBody).toMatchObject({ data: { device: 'Windows' } });
  });

  it('412 when a first save finds a copy already there', async () => {
    const { handle, as, firstSave } = setup();
    await firstSave();
    const res = await handle(request('PUT', { ...(await as()), 'If-None-Match': '*' }, syncFile()));
    expect(res.status).toBe(412);
  });

  it('428 when a save says neither If-Match nor If-None-Match', async () => {
    const { handle, as } = setup();
    expect((await handle(request('PUT', await as(), syncFile()))).status).toBe(428);
  });

  it('refuses a body that is not LifeQuest sync data', async () => {
    const { handle, as } = setup();
    const headers = { ...(await as()), 'If-None-Match': '*' };
    expect((await handle(request('PUT', headers, 'not json'))).status).toBe(400);
    expect((await handle(request('PUT', headers, { format: 'other', data: {} }))).status).toBe(400);
    expect((await handle(request('PUT', headers, { ...syncFile(), data: [] }))).status).toBe(400);
  });

  it('413 for data over the size limit, and nothing is saved', async () => {
    const { handle, as, store } = setup();
    const big = syncFile(['x'.repeat(MAX_BYTES)]);
    const res = await handle(request('PUT', { ...(await as()), 'If-None-Match': '*' }, big));
    expect(res.status).toBe(413);
    expect(store.current.size).toBe(0);
  });

  it('keeps at most one history copy an hour, each expiring after 30 days', async () => {
    const { handle, as, firstSave, store, advance } = setup();
    let version = await firstSave();
    const save = async (title: string) => {
      const res = await handle(request('PUT', { ...(await as()), 'If-Match': version }, syncFile([title])));
      version = (res.jsonBody as { version: string }).version;
    };
    advance(10 * 60_000);
    await save('ten minutes later');
    advance(55 * 60_000);
    await save('an hour after the first');
    const copies = store.history.get('user-a')!;
    expect(copies).toHaveLength(2);
    expect(copies.every((c) => c.ttl === HISTORY_TTL_SECONDS)).toBe(true);
    expect((copies[1].file as ReturnType<typeof syncFile>).data.tasks[0].title).toBe('an hour after the first');
  });

  it('DELETE removes the copy and its history', async () => {
    const { handle, as, firstSave, store } = setup();
    await firstSave();
    const res = await handle(request('DELETE', await as()));
    expect(res.status).toBe(204);
    expect(store.current.size).toBe(0);
    expect(store.history.size).toBe(0);
    expect((await handle(request('GET', await as()))).status).toBe(404);
  });
});

describe('one user can never reach another user\'s data', () => {
  it('reads, saves and deletes only touch the caller\'s own document', async () => {
    const { handle, as, firstSave, store } = setup();
    const aVersion = await firstSave('user-a', syncFile(["A's quest"]));
    await firstSave('user-b', syncFile(["B's quest"]));

    // B reads: only B's data.
    const read = await handle(request('GET', await as('user-b')));
    expect(read.jsonBody).toMatchObject({ data: { data: { tasks: [{ title: "B's quest" }] } } });

    // B tries to overwrite using A's version: it is checked against B's own document and refused.
    const overwrite = await handle(request('PUT', { ...(await as('user-b')), 'If-Match': aVersion }, syncFile(['hijacked'])));
    expect(overwrite.status).toBe(412);

    // B deletes: A's data is untouched.
    await handle(request('DELETE', await as('user-b')));
    expect(store.current.has('user-b')).toBe(false);
    expect((store.current.get('user-a')!.file as ReturnType<typeof syncFile>).data.tasks[0].title).toBe("A's quest");
  });

  it('a user ID sent in the request is ignored', async () => {
    const { handle, as, firstSave } = setup();
    await firstSave('user-a', syncFile(["A's quest"]));
    const res = await handle(request('GET', { ...(await as('user-b')), 'X-User-Id': 'user-a' }));
    expect(res.status).toBe(404);
  });
});
