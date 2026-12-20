/** Settings read from the Function app's application settings (addendum A6 §4, §7). None are secrets. */
export interface ApiConfig {
  /** The LifeQuest External ID tenant. Tokens from any other tenant are refused. */
  tenantId: string;
  /** The app registration's client ID: the `aud` every access token must carry. */
  clientId: string;
  /** Exact `iss` value, as the tenant's OpenID metadata publishes it. */
  issuer: string;
  /** Where the tenant publishes its token-signing public keys. */
  jwksUri: string;
  /** The delegated permission every call needs. */
  scope: string;
  cosmosEndpoint: string;
  database: string;
  container: string;
  /** Sign-in passes (docs/spec-azure-sync.md §3a). */
  sessionsContainer: string;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): ApiConfig {
  const need = (name: string) => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`Missing application setting ${name}`);
    return value;
  };
  return {
    tenantId: need('AUTH_TENANT_ID'),
    clientId: need('AUTH_CLIENT_ID'),
    issuer: need('AUTH_ISSUER'),
    jwksUri: need('AUTH_JWKS_URI'),
    scope: env.AUTH_SCOPE?.trim() || 'data.readwrite',
    cosmosEndpoint: need('COSMOS_ENDPOINT'),
    database: env.COSMOS_DATABASE?.trim() || 'lifequest',
    container: env.COSMOS_CONTAINER?.trim() || 'userdata',
    sessionsContainer: env.COSMOS_SESSIONS_CONTAINER?.trim() || 'sessions',
  };
}
