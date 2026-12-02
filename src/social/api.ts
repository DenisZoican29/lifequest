import { CLOUD } from '../config';

/** Friends API client (`/api/social`, docs/spec-friends-activity.md). Types mirror the server. */

export type Relationship = 'self' | 'none' | 'sent' | 'received' | 'friends';

export interface Person {
  name: string;
  displayName: string;
  /** 0–5: a stable avatar color. */
  color: number;
}

export interface Sharing {
  completions: boolean;
  completionsSince?: string;
  milestones: boolean;
  milestonesSince?: string;
  titles: boolean;
}

export interface MyAccount extends Person {
  sharing: Sharing;
}

export interface Friend extends Person {
  since?: string;
  muted: boolean;
}

export interface PendingRequest extends Person {
  at: string;
}

export interface People {
  friends: Friend[];
  received: PendingRequest[];
  sent: PendingRequest[];
}

export interface ActivityEvent {
  id: string;
  person: Person;
  kind: 'quest' | 'milestone';
  questType?: 'main' | 'side';
  title?: string;
  occurredAt: string;
  cheers: number;
  cheered: boolean;
}

export interface SearchResult extends Person {
  relationship: Relationship;
}

export class FriendsError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 0,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'FriendsError';
  }
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export const SOCIAL_URL = CLOUD.apiUrl.replace(/\/data$/, '/social');

export function socialApi(getToken: () => Promise<string>, { url = SOCIAL_URL, fetchFn = (u: string, i: RequestInit) => fetch(u, i) }: { url?: string; fetchFn?: Fetch } = {}) {
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let token: string;
    try {
      token = await getToken();
    } catch (e) {
      const code = (e as { code?: string })?.code;
      throw new FriendsError(code === 'network' ? 'network' : 'auth', code === 'network' ? "You're offline." : 'Sign in to use Friends.');
    }
    let res: Response;
    try {
      res = await fetchFn(`${url}/${path}`, {
        method,
        cache: 'no-store',
        headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new FriendsError('network', "Couldn't connect. Check your connection and try again.");
    }
    if (res.status === 204) return undefined as T;
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const { error, message, ...extra } = json as { error?: string; message?: string };
      const code = error ?? (res.status === 401 ? 'auth' : res.status >= 500 ? 'server' : 'error');
      throw new FriendsError(code, message ?? 'Something went wrong. Try again.', res.status, extra);
    }
    return json as T;
  }

  const enc = encodeURIComponent;
  return {
    me: () => call<{ account: MyAccount | null }>('GET', 'me'),
    saveMe: (input: { name?: string; displayName?: string }) => call<{ account: MyAccount }>('PUT', 'me', input),
    deleteMe: () => call<void>('DELETE', 'me'),
    nameAvailable: (name: string) => call<{ name: string | null; available: boolean }>('GET', `names/${enc(name)}`),
    saveSharing: (sharing: Partial<Sharing>) => call<{ sharing: Sharing }>('PUT', 'sharing', sharing),
    search: (name: string) => call<{ result: SearchResult | null }>('GET', `search?name=${enc(name)}`),
    people: () => call<People>('GET', 'people'),
    sendRequest: (name: string) => call<{ relationship: Relationship }>('POST', 'requests', { name }),
    accept: (name: string) => call<{ relationship: Relationship }>('POST', `requests/${enc(name)}/accept`),
    decline: (name: string) => call<void>('POST', `requests/${enc(name)}/decline`),
    cancel: (name: string) => call<void>('DELETE', `requests/${enc(name)}`),
    remove: (name: string) => call<void>('DELETE', `friends/${enc(name)}`),
    mute: (name: string) => call<void>('PUT', `mutes/${enc(name)}`),
    unmute: (name: string) => call<void>('DELETE', `mutes/${enc(name)}`),
    feed: (from: string) => call<{ events: ActivityEvent[] }>('GET', `feed?from=${enc(from)}`),
    cheer: (owner: string, id: string, on: boolean) =>
      call<{ cheers: number; cheered: boolean }>(on ? 'PUT' : 'DELETE', `events/${enc(owner)}/${id}/cheer`),
    publish: (event: { id: string; kind: 'quest' | 'milestone'; questType?: 'main' | 'side'; title?: string; occurredAt: string }) =>
      call<void>('POST', 'events', event),
  };
}

export type SocialApi = ReturnType<typeof socialApi>;
