import { CosmosClient } from '@azure/cosmos';
import { app, type HttpRequest } from '@azure/functions';
import { DefaultAzureCredential } from '@azure/identity';

import { createVerifier, remoteKeys } from '../auth.js';
import { loadConfig } from '../config.js';
import { createHandler } from '../handler.js';
import { createSessionHandler } from '../session-handler.js';
import { cosmosPassStore, createPasses, passOrToken } from '../sessions.js';
import { createSocialHandler } from '../social/handler.js';
import { cosmosSocialStore } from '../social/store.js';
import { cosmosStore } from '../store.js';

let handlers:
  | { data: ReturnType<typeof createHandler>; social: ReturnType<typeof createSocialHandler>; session: ReturnType<typeof createSessionHandler> }
  | undefined;

/** Built once per instance, so warm calls reuse the Cosmos client and the cached signing keys. */
function build() {
  const cfg = loadConfig();
  // Managed identity in Azure, your `az login` locally. There is no database key.
  const client = new CosmosClient({ endpoint: cfg.cosmosEndpoint, aadCredentials: new DefaultAzureCredential() });
  const db = client.database(cfg.database);
  const microsoft = createVerifier({ issuer: cfg.issuer, audience: cfg.clientId, tenantId: cfg.tenantId, scope: cfg.scope }, remoteKeys(cfg.jwksUri));
  const passes = createPasses(cosmosPassStore(db.container(cfg.sessionsContainer)));
  // Data and friends calls take a LifeQuest pass, or a Microsoft token from an app not yet updated.
  const verify = passOrToken(passes, microsoft);
  // console output goes to Application Insights; it stays correct when calls overlap on one instance.
  const log = (message: string, error?: unknown) => console.error(`[lifequest] ${message}`, error);
  return {
    data: createHandler({ verify, store: cosmosStore(db.container(cfg.container)), log }),
    social: createSocialHandler({ verify, store: cosmosSocialStore(db), log }),
    session: createSessionHandler({ microsoft, passes, log }),
  };
}

/** The private sync copy (addendum A6). */
app.http('data', {
  methods: ['GET', 'PUT', 'DELETE'],
  authLevel: 'anonymous',
  route: 'data',
  handler: async (req: HttpRequest) => {
    handlers ??= build();
    return handlers.data(req);
  },
});

/** Friends: account names, requests, sharing and activity (docs/spec-friends-activity.md). */
app.http('social', {
  methods: ['GET', 'PUT', 'POST', 'DELETE'],
  authLevel: 'anonymous',
  route: 'social/{*path}',
  handler: async (req: HttpRequest) => {
    handlers ??= build();
    return handlers.social({
      method: req.method,
      path: req.params.path ?? '',
      query: req.query,
      headers: req.headers,
      text: () => req.text(),
    });
  },
});

/** Sign-in passes: start, renew, sign out, signed-in devices (docs/spec-azure-sync.md §3a). */
app.http('session', {
  methods: ['GET', 'POST', 'DELETE'],
  authLevel: 'anonymous',
  route: 'session/{*path}',
  handler: async (req: HttpRequest) => {
    handlers ??= build();
    return handlers.session({ method: req.method, path: req.params.path ?? '', headers: req.headers, text: () => req.text() });
  },
});
