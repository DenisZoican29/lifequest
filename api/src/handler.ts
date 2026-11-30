import { AuthError, KeysUnavailable, type Verify } from './auth.js';
import { PreconditionFailed, RateLimited, type DataStore } from './store.js';

/** The parts of an HTTP request the handler reads (matches `@azure/functions` HttpRequest). */
export interface ApiRequest {
  method: string;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}

export interface ApiResponse {
  status: number;
  jsonBody?: unknown;
  headers: Record<string, string>;
}

export interface HandlerDeps {
  verify: Verify;
  store: DataStore;
  now?: () => Date;
  log?: (message: string, error?: unknown) => void;
}

/** A Cosmos DB document can hold 2 MB; saves over this are refused with 413 (A6 §5). */
export const MAX_BYTES = 1_800_000;
/** At most one history copy an hour, each kept for 30 days (A6 §5). */
export const HISTORY_EVERY_MS = 60 * 60 * 1000;
export const HISTORY_TTL_SECONDS = 30 * 24 * 60 * 60;

const FORMAT = 'lifequest-sync';
const BASE_HEADERS = { 'Cache-Control': 'no-store' };

const reply = (status: number, jsonBody?: unknown, headers: Record<string, string> = {}): ApiResponse => ({
  status,
  ...(jsonBody === undefined ? {} : { jsonBody }),
  headers: { ...BASE_HEADERS, ...headers },
});
const fail = (status: number, error: string, message: string, headers?: Record<string, string>) =>
  reply(status, { error, message }, headers);

/** True when the body is shaped like the app's A5 sync file. */
function isSyncFile(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const f = value as Record<string, unknown>;
  return (
    f.format === FORMAT &&
    typeof f.version === 'number' &&
    typeof f.savedAt === 'string' &&
    typeof f.device === 'string' &&
    !!f.data &&
    typeof f.data === 'object' &&
    !Array.isArray(f.data)
  );
}

/**
 * `/api/data` (addendum A6 §4). Every call needs a valid access token; the user's document is
 * chosen only by the token's `oid`, never by anything the request says.
 */
export function createHandler({ verify, store, now = () => new Date(), log = () => undefined }: HandlerDeps) {
  async function put(userId: string, req: ApiRequest): Promise<ApiResponse> {
    const ifMatch = req.headers.get('if-match')?.trim();
    const create = req.headers.get('if-none-match')?.trim() === '*';
    if (!ifMatch && !create) {
      return fail(428, 'precondition-required', 'Send If-Match with the version you read, or If-None-Match: * for the first save.');
    }

    const text = await req.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) {
      return fail(413, 'too-large', 'Your data is too large to sync.');
    }
    let file: unknown;
    try {
      file = JSON.parse(text);
    } catch {
      return fail(400, 'invalid', 'The body is not JSON.');
    }
    if (!isSyncFile(file)) return fail(400, 'invalid', 'The body is not LifeQuest sync data.');

    // The current copy decides whether this save also becomes an hourly history copy.
    const current = create ? null : await store.read(userId);
    if (!create && (!current || current.version !== ifMatch)) {
      return fail(412, 'conflict', 'Another device saved in between. Read the newer copy and try again.');
    }
    const at = now();
    const last = current?.historyAt ? Date.parse(current.historyAt) : NaN;
    const keepHistory = Number.isNaN(last) || at.getTime() - last >= HISTORY_EVERY_MS;
    const historyAt = keepHistory ? at.toISOString() : current?.historyAt;

    const version = await store.save(userId, file, historyAt, create ? { create: true } : { ifMatch: ifMatch! });
    if (keepHistory) {
      // A missed backup copy must not fail a save that already succeeded.
      await store.addHistory(userId, file, at.toISOString(), HISTORY_TTL_SECONDS).catch((e) => log('history copy failed', e));
    }
    return reply(200, { version }, { ETag: version });
  }

  return async function handle(req: ApiRequest): Promise<ApiResponse> {
    try {
      const userId = await verify(req.headers.get('authorization'));
      switch (req.method.toUpperCase()) {
        case 'GET': {
          const current = await store.read(userId);
          if (!current) return fail(404, 'not-found', 'Nothing saved yet.');
          return reply(200, { version: current.version, data: current.file }, { ETag: current.version });
        }
        case 'PUT':
          return await put(userId, req);
        case 'DELETE':
          await store.remove(userId);
          return reply(204);
        default:
          return fail(405, 'method-not-allowed', 'Use GET, PUT or DELETE.', { Allow: 'GET, PUT, DELETE' });
      }
    } catch (e) {
      if (e instanceof AuthError) {
        return fail(e.status, e.status === 401 ? 'auth' : 'forbidden', e.message, e.status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {});
      }
      if (e instanceof PreconditionFailed) return fail(412, 'conflict', e.message);
      if (e instanceof RateLimited) return fail(429, 'rate-limit', 'Too many requests. Sync will try again shortly.', { 'Retry-After': '5' });
      if (e instanceof KeysUnavailable) {
        log('could not fetch signing keys', e);
        return fail(503, 'server', 'Sign-in check is unavailable. Sync will try again later.', { 'Retry-After': '30' });
      }
      log('request failed', e);
      return fail(500, 'server', 'Sync failed on the server. It will try again later.');
    }
  };
}
