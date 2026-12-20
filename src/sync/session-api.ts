import { CLOUD } from '../config';
import { SyncError } from './remote';

/** Sign-in passes (`/api/session`, docs/spec-azure-sync.md §3a). Types mirror the server. */

export interface Pass {
  pass: string;
  /** ISO time. */
  expiresAt: string;
}

/** A device signed in to this account, as Settings lists it. */
export interface SignedInDevice {
  id: string;
  device: string;
  signedInAt: string;
  lastActiveAt: string;
  current: boolean;
}

export interface SessionApi {
  /** Swaps a Microsoft access token from an email sign-in for a pass. */
  start(accessToken: string, device: string): Promise<Pass>;
  renew(pass: string): Promise<Pass>;
  end(pass: string): Promise<void>;
  endAll(pass: string): Promise<void>;
  devices(pass: string): Promise<SignedInDevice[]>;
  endDevice(pass: string, id: string): Promise<void>;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export const SESSION_URL = CLOUD.apiUrl.replace(/\/data$/, '/session');

export function sessionApi({ url = SESSION_URL, fetchFn = (u: string, i: RequestInit) => fetch(u, i) }: { url?: string; fetchFn?: Fetch } = {}): SessionApi {
  async function call<T>(method: string, path: string, bearer: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetchFn(`${url}/${path}`, {
        method,
        cache: 'no-store',
        headers: { Authorization: `Bearer ${bearer}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new SyncError('network', "Couldn't reach the cloud. Check your connection.");
    }
    if (res.status === 401) throw new SyncError('auth', 'Your sign-in has expired. Sign in again to keep syncing.');
    if (res.status === 429) throw new SyncError('rate-limit', 'Too many requests. Try again shortly.');
    if (!res.ok) throw new SyncError('server', `The cloud had a problem (error ${res.status}). Try again later.`);
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  const checked = (p: Pass): Pass => {
    if (typeof p?.pass !== 'string' || typeof p.expiresAt !== 'string') throw new SyncError('invalid', "The cloud didn't confirm the sign-in.");
    return p;
  };

  return {
    start: async (accessToken, device) => checked(await call<Pass>('POST', 'start', accessToken, { device })),
    renew: async (pass) => checked(await call<Pass>('POST', 'renew', pass)),
    end: (pass) => call<void>('POST', 'end', pass),
    endAll: (pass) => call<void>('POST', 'end-all', pass),
    devices: async (pass) => (await call<{ devices: SignedInDevice[] }>('GET', 'devices', pass)).devices,
    endDevice: (pass, id) => call<void>('DELETE', `devices/${encodeURIComponent(id)}`, pass),
  };
}
