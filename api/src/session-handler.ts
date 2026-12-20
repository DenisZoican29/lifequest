import { AuthError, KeysUnavailable, type Verify } from './auth.js';
import type { ApiResponse } from './handler.js';
import { bearer, type PassDoc, type Passes } from './sessions.js';
import { RateLimited } from './store.js';

/**
 * `/api/session/...` (docs/spec-azure-sync.md §3a):
 *
 * | Call | Needs | Does |
 * |---|---|---|
 * | `POST start` | Microsoft access token | Body `{ device }`. Answers `201 { pass, expiresAt }`. |
 * | `POST renew` | pass | A new pass for the same device; the old one keeps working an hour. |
 * | `POST end` | pass | Signs this device out. Always `204`, also for a pass that no longer works. |
 * | `POST end-all` | pass | Signs every device of this account out. |
 * | `GET devices` | pass | `{ devices: [{ id, device, signedInAt, lastActiveAt, current }] }` |
 * | `DELETE devices/<id>` | pass | Signs that device out. |
 */

export interface SessionRequest {
  method: string;
  /** Path after `/api/session/`, e.g. `renew` or `devices/abc`. */
  path: string;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}

export interface SessionDeps {
  /** Checks a Microsoft access token (only `start` takes one). */
  microsoft: Verify;
  passes: Passes;
  log?: (message: string, error?: unknown) => void;
}

const reply = (status: number, jsonBody?: unknown, headers: Record<string, string> = {}): ApiResponse => ({
  status,
  ...(jsonBody === undefined ? {} : { jsonBody }),
  headers: { 'Cache-Control': 'no-store', ...headers },
});
const fail = (status: number, error: string, message: string, headers?: Record<string, string>) => reply(status, { error, message }, headers);

export function createSessionHandler({ microsoft, passes, log = () => undefined }: SessionDeps) {
  async function current(req: SessionRequest): Promise<PassDoc> {
    const doc = await passes.find(bearer(req.headers.get('authorization')) ?? '');
    if (!doc) throw new AuthError(401, 'Your sign-in has expired. Sign in again.');
    return doc;
  }

  async function device(req: SessionRequest): Promise<unknown> {
    const text = await req.text();
    if (!text || text.length > 2000) return undefined;
    try {
      return (JSON.parse(text) as { device?: unknown })?.device;
    } catch {
      return undefined;
    }
  }

  async function route(req: SessionRequest): Promise<ApiResponse> {
    const method = req.method.toUpperCase();
    const parts = req.path.split('/').filter(Boolean);
    const [first, id] = parts;

    if (method === 'POST' && parts.length === 1) {
      switch (first) {
        case 'start': {
          const userId = await microsoft(req.headers.get('authorization'));
          const issued = await passes.start(userId, await device(req));
          return reply(201, issued);
        }
        case 'renew':
          return reply(200, await passes.renew(await current(req)));
        case 'end': {
          // Signing out must always succeed on the device, so a pass that already stopped working is fine.
          const doc = await passes.find(bearer(req.headers.get('authorization')) ?? '');
          if (doc) await passes.endDevice(doc.userId, doc.deviceId);
          return reply(204);
        }
        case 'end-all': {
          const doc = await current(req);
          await passes.endAll(doc.userId);
          return reply(204);
        }
      }
    }
    if (first === 'devices' && parts.length === 1 && method === 'GET') {
      const doc = await current(req);
      return reply(200, { devices: await passes.devices(doc.userId, doc.deviceId) });
    }
    if (first === 'devices' && parts.length === 2 && method === 'DELETE') {
      const doc = await current(req);
      await passes.endDevice(doc.userId, decodeURIComponent(id!));
      return reply(204);
    }
    return fail(404, 'not-found', 'Unknown session call.');
  }

  return async function handle(req: SessionRequest): Promise<ApiResponse> {
    try {
      return await route(req);
    } catch (e) {
      if (e instanceof AuthError) {
        return fail(e.status, e.status === 401 ? 'auth' : 'forbidden', e.message, e.status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {});
      }
      if (e instanceof RateLimited) return fail(429, 'rate-limit', 'Too many requests. Try again shortly.', { 'Retry-After': '5' });
      if (e instanceof KeysUnavailable) {
        log('could not fetch signing keys', e);
        return fail(503, 'server', 'Sign-in check is unavailable. Try again later.', { 'Retry-After': '30' });
      }
      log('session request failed', e);
      return fail(500, 'server', 'Signing in failed on the server. Try again later.');
    }
  };
}
