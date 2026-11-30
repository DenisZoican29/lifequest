/**
 * The sync file in a private GitHub repo, through GitHub's REST "contents" API. GitHub allows
 * these calls straight from a web page, so no server is needed. The token is a fine-grained
 * personal access token limited to that one repo (Contents: read and write).
 */

export const SYNC_FILE = 'lifequest.json';
const API = 'https://api.github.com';

export interface RepoRef {
  owner: string;
  repo: string;
}

export interface RemoteFile {
  /** GitHub's id of this version of the file; writing needs it, so a stale write is refused. */
  sha: string;
  data: unknown;
}

/** Where the sync file lives. `null` from `read` means there is no file yet. */
export interface RemoteStore {
  read(): Promise<RemoteFile | null>;
  /** Returns the new sha. Throws a `SyncError` with code `conflict` if the file changed since `sha`. */
  write(data: unknown, sha: string | undefined, message: string): Promise<string>;
}

export type SyncErrorCode =
  | 'auth'
  | 'forbidden'
  | 'not-found'
  | 'conflict'
  | 'rate-limit'
  | 'network'
  | 'invalid'
  | 'server'
  /** The sync would remove most of the data; it waits for the user (`SyncEngine.resolveLargeDelete`). */
  | 'large-delete';

export class SyncError extends Error {
  constructor(readonly code: SyncErrorCode, message: string) {
    super(message);
    this.name = 'SyncError';
  }
}

/** Accepts `owner/repo`, `github.com/owner/repo` or a full repo URL. */
export function parseRepo(input: string): RepoRef | undefined {
  const cleaned = input
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '');
  const m = /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/.exec(cleaned);
  return m ? { owner: m[1], repo: m[2] } : undefined;
}

export const repoLabel = (r: RepoRef) => `${r.owner}/${r.repo}`;

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function fromBase64(b64: string): string {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export function githubStore(ref: RepoRef, token: string, fetchFn: Fetch = (u, i) => fetch(u, i)): RemoteStore {
  const repoUrl = `${API}/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}`;
  const fileUrl = `${repoUrl}/contents/${SYNC_FILE}`;
  const headers = (accept = 'application/vnd.github+json') => ({
    Accept: accept,
    Authorization: `Bearer ${token.trim()}`,
    'X-GitHub-Api-Version': '2022-11-28',
  });

  async function call(url: string, init: RequestInit): Promise<Response> {
    try {
      // no-store: a cached copy of the file would make this device miss the other's changes.
      return await fetchFn(url, { cache: 'no-store', ...init });
    } catch {
      throw new SyncError('network', "Couldn't reach GitHub. Check your connection.");
    }
  }

  async function fail(res: Response, what: 'read' | 'write'): Promise<never> {
    if (res.status === 401) throw new SyncError('auth', "GitHub didn't accept the token. It may be mistyped or expired.");
    if ((res.status === 403 || res.status === 429) && res.headers.get('x-ratelimit-remaining') === '0') {
      throw new SyncError('rate-limit', 'GitHub is limiting requests for a while. Sync will try again later.');
    }
    if (res.status === 403) {
      throw new SyncError('forbidden', what === 'write'
        ? "The token can read this repo but can't save to it. Give it Contents: Read and write."
        : "The token can't open this repo. Give it access to this repo with Contents: Read and write.");
    }
    if (res.status === 404) throw new SyncError('not-found', 'Repo not found. Check the name, and that the token has access to it.');
    if (res.status === 409 || res.status === 422) throw new SyncError('conflict', 'The data on GitHub changed while saving.');
    throw new SyncError('server', `GitHub had a problem (error ${res.status}). Sync will try again later.`);
  }

  return {
    async read() {
      const res = await call(fileUrl, { headers: headers() });
      if (res.status === 404) {
        // No file yet (or an empty repo) — unless the repo itself is missing or out of reach.
        const repo = await call(repoUrl, { headers: headers() });
        if (!repo.ok) return fail(repo, 'read');
        return null;
      }
      if (!res.ok) return fail(res, 'read');
      const meta = (await res.json()) as { sha?: string; content?: string; encoding?: string; type?: string };
      if (meta.type !== 'file' || !meta.sha) throw new SyncError('invalid', `${SYNC_FILE} in this repo is not a file.`);
      let text: string;
      if (meta.encoding === 'base64' && meta.content) {
        text = fromBase64(meta.content);
      } else {
        // Files over 1 MB come without content; ask for the raw bytes instead.
        const raw = await call(fileUrl, { headers: headers('application/vnd.github.raw+json') });
        if (!raw.ok) return fail(raw, 'read');
        text = await raw.text();
      }
      try {
        return { sha: meta.sha, data: JSON.parse(text) as unknown };
      } catch {
        throw new SyncError('invalid', `${SYNC_FILE} in this repo isn't valid LifeQuest data.`);
      }
    },

    async write(data, sha, message) {
      const res = await call(fileUrl, {
        method: 'PUT',
        headers: { ...headers(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, content: toBase64(`${JSON.stringify(data, null, 1)}\n`), ...(sha ? { sha } : {}) }),
      });
      if (!res.ok) return fail(res, 'write');
      const out = (await res.json()) as { content?: { sha?: string } };
      if (!out.content?.sha) throw new SyncError('server', 'GitHub saved the file but sent an unexpected reply.');
      return out.content.sha;
    },
  };
}
