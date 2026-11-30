import { CosmosClient } from '@azure/cosmos';
import { app, type HttpRequest } from '@azure/functions';
import { DefaultAzureCredential } from '@azure/identity';

import { createVerifier, remoteKeys } from '../auth.js';
import { loadConfig } from '../config.js';
import { createHandler } from '../handler.js';
import { cosmosStore } from '../store.js';

let handle: ReturnType<typeof createHandler> | undefined;

/** Built once per instance, so warm calls reuse the Cosmos client and the cached signing keys. */
function build() {
  const cfg = loadConfig();
  // Managed identity in Azure, your `az login` locally. There is no database key.
  const client = new CosmosClient({ endpoint: cfg.cosmosEndpoint, aadCredentials: new DefaultAzureCredential() });
  return createHandler({
    verify: createVerifier({ issuer: cfg.issuer, audience: cfg.clientId, tenantId: cfg.tenantId, scope: cfg.scope }, remoteKeys(cfg.jwksUri)),
    store: cosmosStore(client.database(cfg.database).container(cfg.container)),
    // console output goes to Application Insights; it stays correct when calls overlap on one instance.
    log: (message, error) => console.error(`[lifequest] ${message}`, error),
  });
}

app.http('data', {
  methods: ['GET', 'PUT', 'DELETE'],
  authLevel: 'anonymous',
  route: 'data',
  handler: async (req: HttpRequest) => {
    handle ??= build();
    return handle(req);
  },
});
