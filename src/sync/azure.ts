import { CLOUD } from '../config';
import { SyncError, type RemoteStore } from './remote';

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/**
 * The synced copy behind the LifeQuest API (`/api/data`, addendum A6 §4). Every call carries a
 * fresh access token from `getToken`, which throws a `SyncError` itself when signing in again is
 * needed.
 */
export function azureStore(
  getToken: () => Promise<string>,
  { url = CLOUD.apiUrl, fetchFn = (u: string, i: RequestInit) => fetch(u, i) }: { url?: string; fetchFn?: Fetch } = {},
): RemoteStore {
  async function call(init: RequestInit): Promise<Response> {
    const token = await getToken();
    let res: Response;
    try {
      // no-store: a cached copy would make this device miss other devices' changes.
      res = await fetchFn(url, { cache: 'no-store', ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
    } catch {
      throw new SyncError('network', "Couldn't reach the cloud. Check your connection.");
    }
    if (res.ok || res.status === 404) return res;
    switch (res.status) {
      case 401:
        throw new SyncError('auth', 'Your sign-in has expired. Sign in again to keep syncing.');
      case 403:
        throw new SyncError('forbidden', "This account isn't allowed to sync. Sign in again.");
      case 412:
        throw new SyncError('conflict', 'Another device saved at the same time.');
      case 413:
        throw new SyncError('too-large', 'Your data is too large to sync.');
      case 429:
        throw new SyncError('rate-limit', 'Too many syncs at once. Sync will try again shortly.');
      case 400:
        throw new SyncError('invalid', "The cloud didn't accept this data.");
      default:
        throw new SyncError('server', `The cloud had a problem (error ${res.status}). Sync will try again later.`);
    }
  }

  return {
    async read() {
      const res = await call({ method: 'GET' });
      if (res.status === 404) return null;
      const body = (await res.json()) as { version?: string; data?: unknown };
      if (typeof body.version !== 'string') throw new SyncError('invalid', "The cloud copy couldn't be read.");
      return { version: body.version, data: body.data };
    },

    async write(data, version) {
      const res = await call({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...(version ? { 'If-Match': version } : { 'If-None-Match': '*' }) },
        body: JSON.stringify(data),
      });
      // A 404 here means the copy was deleted since it was read: treat it like any other conflict.
      if (res.status === 404) throw new SyncError('conflict', 'The cloud copy changed while saving.');
      const body = (await res.json()) as { version?: string };
      if (typeof body.version !== 'string') throw new SyncError('invalid', "The cloud didn't confirm the save.");
      return body.version;
    },

    async remove() {
      await call({ method: 'DELETE' });
    },
  };
}
