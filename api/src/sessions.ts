import { createHash, randomBytes } from 'node:crypto';

import type { Container } from '@azure/cosmos';

import { AuthError, type Verify } from './auth.js';
import { RateLimited } from './store.js';

/**
 * LifeQuest's own sign-in passes (docs/spec-azure-sync.md §3a). After one email sign-in the app
 * swaps the short-lived Microsoft token for a pass, a long random code it sends on every call
 * instead. The server keeps only a hash of each pass, so the stored documents can't be used as
 * passes. A pass stops working after 90 days without use, one year after the sign-in it came from,
 * or when it is signed out.
 */

/** Every pass starts with this, so the API can tell it from a Microsoft access token. */
export const PASS_PREFIX = 'lqs_';
/** A pass not used (renewed) for this long stops working. */
export const IDLE_MS = 90 * 24 * 60 * 60 * 1000;
/** However often it is used, a sign-in lasts at most this long. */
export const MAX_MS = 365 * 24 * 60 * 60 * 1000;
/** A renewed pass keeps working this long, for a request already on its way or another open tab. */
export const GRACE_MS = 60 * 60 * 1000;
/** Device names are shown in Settings; anything longer is cut. */
const DEVICE_MAX = 60;

/** One stored pass. Several passes of one device (renewals still in their grace time) share `deviceId`. */
export interface PassDoc {
  /** SHA-256 of the pass, base64url. The pass itself is never stored. */
  id: string;
  userId: string;
  /** Random, fixed for one sign-in on one device. Shown to the user to sign that device out. */
  deviceId: string;
  /** "iPhone · Safari": what the app said it runs on. */
  device: string;
  /** The email sign-in this pass comes from. The one-year limit counts from here. */
  createdAt: string;
  /** When this pass was handed out (the last renewal). */
  issuedAt: string;
  expiresAt: string;
  /** Set when a newer pass replaced this one; it then only lives out its grace time. */
  replacedAt?: string;
  /** Seconds, so Cosmos DB removes the document on its own once it has expired. */
  ttl: number;
}

export interface PassStore {
  get(id: string): Promise<PassDoc | null>;
  put(doc: PassDoc): Promise<void>;
  delete(id: string): Promise<void>;
  ofUser(userId: string): Promise<PassDoc[]>;
}

export interface Issued {
  pass: string;
  expiresAt: string;
}

/** A signed-in device as Settings lists it. */
export interface DeviceInfo {
  id: string;
  device: string;
  signedInAt: string;
  lastActiveAt: string;
  current: boolean;
}

export const hashPass = (pass: string) => createHash('sha256').update(pass).digest('base64url');
const newPass = () => PASS_PREFIX + randomBytes(32).toString('base64url');
const ttlFor = (expiresAt: number, now: number) => Math.max(60, Math.ceil((expiresAt - now) / 1000) + 3600);

export function cleanDevice(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
  return text.slice(0, DEVICE_MAX) || 'Unknown device';
}

export function createPasses(store: PassStore, now: () => Date = () => new Date()) {
  async function issue(base: Pick<PassDoc, 'userId' | 'deviceId' | 'device' | 'createdAt'>): Promise<Issued> {
    const at = now().getTime();
    const expires = Math.min(at + IDLE_MS, Date.parse(base.createdAt) + MAX_MS);
    const pass = newPass();
    const expiresAt = new Date(expires).toISOString();
    await store.put({ ...base, id: hashPass(pass), issuedAt: new Date(at).toISOString(), expiresAt, ttl: ttlFor(expires, at) });
    return { pass, expiresAt };
  }

  /** The stored pass behind this code, if it still works. */
  async function find(pass: string): Promise<PassDoc | null> {
    if (!pass.startsWith(PASS_PREFIX)) return null;
    const doc = await store.get(hashPass(pass));
    return doc && Date.parse(doc.expiresAt) > now().getTime() ? doc : null;
  }

  async function removeWhere(userId: string, keep: (d: PassDoc) => boolean) {
    for (const d of await store.ofUser(userId)) if (!keep(d)) await store.delete(d.id);
  }

  return {
    find,

    /** After an email sign-in: a new pass for a new device entry. */
    start(userId: string, device: unknown): Promise<Issued> {
      const deviceId = randomBytes(9).toString('base64url');
      return issue({ userId, deviceId, device: cleanDevice(device), createdAt: now().toISOString() });
    },

    /**
     * Swaps a working pass for a new one (the app does this about once a day). The old pass keeps
     * working for its grace time only, so a copied pass soon goes stale.
     */
    async renew(old: PassDoc): Promise<Issued> {
      const issued = await issue({ userId: old.userId, deviceId: old.deviceId, device: old.device, createdAt: old.createdAt });
      const at = now().getTime();
      const end = Math.min(Date.parse(old.expiresAt), at + GRACE_MS);
      await store.put({ ...old, replacedAt: old.replacedAt ?? new Date(at).toISOString(), expiresAt: new Date(end).toISOString(), ttl: ttlFor(end, at) });
      return issued;
    },

    /** Signs this device out: its pass and any older ones still in their grace time. */
    endDevice: (userId: string, deviceId: string) => removeWhere(userId, (d) => d.deviceId !== deviceId),

    /** Signs every device out. */
    endAll: (userId: string) => removeWhere(userId, () => false),

    async devices(userId: string, currentDeviceId: string): Promise<DeviceInfo[]> {
      const at = now().getTime();
      const latest = new Map<string, PassDoc>();
      for (const d of await store.ofUser(userId)) {
        if (Date.parse(d.expiresAt) <= at) continue;
        const seen = latest.get(d.deviceId);
        if (!seen || d.issuedAt > seen.issuedAt) latest.set(d.deviceId, d);
      }
      return [...latest.values()]
        .map((d) => ({ id: d.deviceId, device: d.device, signedInAt: d.createdAt, lastActiveAt: d.issuedAt, current: d.deviceId === currentDeviceId }))
        .sort((a, b) => Number(b.current) - Number(a.current) || b.lastActiveAt.localeCompare(a.lastActiveAt));
    },
  };
}

export type Passes = ReturnType<typeof createPasses>;

/** The bearer value of an `Authorization` header. */
export const bearer = (authorization: string | null | undefined) => /^Bearer\s+(\S+)$/i.exec(authorization?.trim() ?? '')?.[1];

/**
 * The check for `/api/data` and `/api/social`: a LifeQuest pass, or a Microsoft access token (what
 * the app sent before passes, still accepted; each one lasts about an hour).
 */
export function passOrToken(passes: Passes, microsoft: Verify): Verify {
  return async (authorization) => {
    const value = bearer(authorization);
    if (!value?.startsWith(PASS_PREFIX)) return microsoft(authorization);
    const doc = await passes.find(value);
    if (!doc) throw new AuthError(401, 'Your sign-in has expired. Sign in again.');
    return doc.userId;
  };
}

const statusOf = (e: unknown) => (e as { code?: number; statusCode?: number })?.code ?? (e as { statusCode?: number })?.statusCode;

/** Cosmos DB container `sessions`, partition key `/id`, time to live on (set per document). */
export function cosmosPassStore(container: Container): PassStore {
  const fail = (e: unknown): never => {
    if (statusOf(e) === 429) throw new RateLimited();
    throw e;
  };
  return {
    async get(id) {
      try {
        const { resource } = await container.item(id, id).read<PassDoc>();
        return resource ?? null;
      } catch (e) {
        if (statusOf(e) === 404) return null;
        return fail(e);
      }
    },
    async put(doc) {
      try {
        await container.items.upsert(doc);
      } catch (e) {
        fail(e);
      }
    },
    async delete(id) {
      try {
        await container.item(id, id).delete();
      } catch (e) {
        if (statusOf(e) !== 404) fail(e);
      }
    },
    async ofUser(userId) {
      try {
        const { resources } = await container.items
          .query<PassDoc>({ query: 'SELECT * FROM c WHERE c.userId = @u', parameters: [{ name: '@u', value: userId }] })
          .fetchAll();
        return resources;
      } catch (e) {
        return fail(e);
      }
    },
  };
}
