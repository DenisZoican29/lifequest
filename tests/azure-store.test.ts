import { describe, expect, it } from 'vitest';

import { azureStore } from '../src/sync/azure';
import { SyncError } from '../src/sync/remote';

type Call = { url: string; init: RequestInit };

function fakeFetch(responses: (Response | Error)[]) {
  const calls: Call[] = [];
  const fetchFn = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error('no response queued');
    if (next instanceof Error) throw next;
    return next;
  };
  return { calls, fetchFn };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const header = (c: Call, name: string) => (c.init.headers as Record<string, string>)[name];

const URL_ = 'https://api.example/api/data';

describe('azure store (the /api/data client)', () => {
  it('reads the copy with a bearer token, or null when nothing is saved yet', async () => {
    const { calls, fetchFn } = fakeFetch([json(404, { error: 'not-found' }), json(200, { version: '"e1"', data: { format: 'lifequest-sync' } })]);
    const store = azureStore(async () => 'tok-1', { url: URL_, fetchFn });
    expect(await store.read()).toBeNull();
    expect(await store.read()).toEqual({ version: '"e1"', data: { format: 'lifequest-sync' } });
    expect(header(calls[0], 'Authorization')).toBe('Bearer tok-1');
    expect(calls[0].init.cache).toBe('no-store');
  });

  it('a first save sends If-None-Match: *, later saves send If-Match with the version read', async () => {
    const { calls, fetchFn } = fakeFetch([json(200, { version: '"e1"' }), json(200, { version: '"e2"' })]);
    const store = azureStore(async () => 'tok', { url: URL_, fetchFn });
    expect(await store.write({ a: 1 }, undefined)).toBe('"e1"');
    expect(await store.write({ a: 2 }, '"e1"')).toBe('"e2"');
    expect(header(calls[0], 'If-None-Match')).toBe('*');
    expect(header(calls[0], 'If-Match')).toBeUndefined();
    expect(header(calls[1], 'If-Match')).toBe('"e1"');
    expect(calls[1].init.method).toBe('PUT');
    expect(calls[1].init.body).toBe('{"a":2}');
  });

  it('maps answers to the errors the app shows', async () => {
    const cases: [Response | Error, string][] = [
      [json(401, {}), 'auth'],
      [json(403, {}), 'forbidden'],
      [json(412, {}), 'conflict'],
      [json(413, {}), 'too-large'],
      [json(429, {}), 'rate-limit'],
      [json(400, {}), 'invalid'],
      [json(503, {}), 'server'],
      [new TypeError('fetch failed'), 'network'],
    ];
    for (const [res, code] of cases) {
      const { fetchFn } = fakeFetch([res]);
      const err = await azureStore(async () => 'tok', { url: URL_, fetchFn }).write({}, '"e1"').catch((e: unknown) => e);
      expect(err, code).toBeInstanceOf(SyncError);
      expect((err as SyncError).code, code).toBe(code);
    }
  });

  it('a token problem stops the call before anything is sent', async () => {
    const { calls, fetchFn } = fakeFetch([]);
    const store = azureStore(async () => {
      throw new SyncError('auth', 'Sign in to sync.');
    }, { url: URL_, fetchFn });
    await expect(store.read()).rejects.toMatchObject({ code: 'auth' });
    expect(calls).toHaveLength(0);
  });

  it('remove sends DELETE', async () => {
    const { calls, fetchFn } = fakeFetch([new Response(null, { status: 204 })]);
    await azureStore(async () => 'tok', { url: URL_, fetchFn }).remove();
    expect(calls[0].init.method).toBe('DELETE');
  });
});
