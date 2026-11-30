import { describe, expect, it } from 'vitest';

import { githubStore, SyncError } from '../src/sync/github';

type Call = { url: string; init: RequestInit };

/** Fake api.github.com: a repo that may hold one file. */
function fakeApi(opts: { repoExists?: boolean; file?: { sha: string; text: string }; status?: number; headers?: Record<string, string> } = {}) {
  const calls: Call[] = [];
  let file = opts.file;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: opts.headers });
  const fetchFn = async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (opts.status) return json({ message: 'nope' }, opts.status);
    const isFile = url.endsWith('/contents/lifequest.json');
    if (!isFile) return opts.repoExists === false ? json({ message: 'Not Found' }, 404) : json({ full_name: 'me/data' });
    if (init.method === 'PUT') {
      const body = JSON.parse(String(init.body)) as { content: string; sha?: string };
      if (body.sha !== file?.sha) return json({ message: 'sha mismatch' }, 409);
      file = { sha: `${file?.sha ?? 'new'}+1`, text: Buffer.from(body.content, 'base64').toString('utf8') };
      return json({ content: { sha: file.sha } }, 201);
    }
    if (!file) return json({ message: 'Not Found' }, 404);
    return json({ type: 'file', sha: file.sha, encoding: 'base64', content: Buffer.from(file.text).toString('base64').replace(/(.{60})/g, '$1\n') });
  };
  return { calls, fetchFn, get file() { return file; } };
}

const ref = { owner: 'me', repo: 'data' };

describe('GitHub sync file', () => {
  it('no file yet reads as null; writing creates it, with unicode intact', async () => {
    const api = fakeApi();
    const store = githubStore(ref, ' tok ', api.fetchFn);
    expect(await store.read()).toBeNull();
    const sha = await store.write({ title: 'Café ☕ run' }, undefined, 'Sync');
    expect(JSON.parse(api.file!.text)).toEqual({ title: 'Café ☕ run' });
    expect(await store.read()).toEqual({ sha, data: { title: 'Café ☕ run' } });
    const auth = (api.calls[0].init.headers as Record<string, string>).Authorization;
    expect(auth).toBe('Bearer tok');
    expect(api.calls[0].init.cache).toBe('no-store');
  });

  it('a stale write is a conflict', async () => {
    const api = fakeApi({ file: { sha: 'a', text: '{}' } });
    await expect(githubStore(ref, 't', api.fetchFn).write({}, 'old', 'Sync')).rejects.toMatchObject({ code: 'conflict' });
  });

  it('a missing repo, a bad token and a read-only token each say what to fix', async () => {
    await expect(githubStore(ref, 't', fakeApi({ repoExists: false }).fetchFn).read()).rejects.toMatchObject({ code: 'not-found' });
    await expect(githubStore(ref, 't', fakeApi({ status: 401 }).fetchFn).read()).rejects.toMatchObject({ code: 'auth' });
    await expect(githubStore(ref, 't', fakeApi({ status: 403 }).fetchFn).write({}, undefined, 'x')).rejects.toThrow(/Read and write/);
    await expect(githubStore(ref, 't', fakeApi({ status: 403, headers: { 'x-ratelimit-remaining': '0' } }).fetchFn).read()).rejects.toMatchObject({ code: 'rate-limit' });
  });

  it('no connection is a network error', async () => {
    const store = githubStore(ref, 't', async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(store.read()).rejects.toBeInstanceOf(SyncError);
    await expect(store.read()).rejects.toMatchObject({ code: 'network' });
  });
});
