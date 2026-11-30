import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from 'jose';

/** A request the API refuses because of its token: 401 means "sign in again", 403 "not allowed". */
export class AuthError extends Error {
  constructor(readonly status: 401 | 403, message: string) {
    super(message);
    this.name = 'AuthError';
  }
}

/** The sign-in service couldn't be reached to fetch its keys: a server problem, not the user's. */
export class KeysUnavailable extends Error {
  constructor(cause: unknown) {
    super('Could not fetch the token-signing keys', { cause });
    this.name = 'KeysUnavailable';
  }
}

export interface TokenRules {
  issuer: string;
  /** The app registration's client ID. */
  audience: string;
  tenantId: string;
  scope: string;
}

/** Turns an `Authorization` header into the caller's user ID, or throws. */
export type Verify = (authorization: string | null | undefined) => Promise<string>;

/** The tenant's published keys, cached by `jose` and fetched again when an unknown key ID appears. */
export const remoteKeys = (jwksUri: string): JWTVerifyGetKey => createRemoteJWKSet(new URL(jwksUri));

/**
 * Checks an access token (addendum A6 §4): RS256 signature against the tenant's keys, issuer,
 * audience, expiry, tenant and scope. The user ID comes only from the verified `oid` claim.
 */
export function createVerifier(rules: TokenRules, keys: JWTVerifyGetKey): Verify {
  return async (authorization) => {
    const match = /^Bearer\s+(\S+)$/i.exec(authorization?.trim() ?? '');
    if (!match) throw new AuthError(401, 'Sign in to sync.');

    let payload;
    try {
      ({ payload } = await jwtVerify(match[1], keys, {
        issuer: rules.issuer,
        audience: rules.audience,
        algorithms: ['RS256'],
        clockTolerance: 60,
      }));
    } catch (e) {
      // Failing to reach the key endpoint must not look like a bad token, or every device would
      // be told to sign in again during an outage.
      if (e instanceof errors.JWKSTimeout || !(e instanceof errors.JOSEError)) throw new KeysUnavailable(e);
      throw new AuthError(401, 'Your sign-in has expired. Sign in again.');
    }

    if (payload.tid !== rules.tenantId) throw new AuthError(401, 'This sign-in is not for LifeQuest.');
    const scopes = typeof payload.scp === 'string' ? payload.scp.split(' ') : [];
    if (!scopes.includes(rules.scope)) throw new AuthError(403, 'This sign-in may not read or save LifeQuest data.');
    if (typeof payload.oid !== 'string' || !payload.oid) throw new AuthError(401, 'This sign-in has no user.');
    return payload.oid;
  };
}
