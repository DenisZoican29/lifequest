import type { Container } from '@azure/cosmos';

/** This user's current copy, as stored. */
export interface Current {
  /** Cosmos DB's ETag: changes on every save. The app sends it back in `If-Match`. */
  version: string;
  /** The A5 sync file, exactly as the app sent it. */
  file: unknown;
  /** When the last history copy was kept (at most one an hour). */
  historyAt?: string;
}

export type SaveCondition = { ifMatch: string } | { create: true };

/** Another device saved in between (stale `If-Match`), or a first save found a copy already there. */
export class PreconditionFailed extends Error {
  constructor() {
    super('Another device saved in between.');
    this.name = 'PreconditionFailed';
  }
}

export class RateLimited extends Error {
  constructor() {
    super('Too many requests.');
    this.name = 'RateLimited';
  }
}

/** Storage for one document per user, plus history copies (addendum A6 §5). */
export interface DataStore {
  read(userId: string): Promise<Current | null>;
  /** Saves the current copy and returns its new version. Throws `PreconditionFailed`. */
  save(userId: string, file: unknown, historyAt: string | undefined, condition: SaveCondition): Promise<string>;
  /** Keeps a history copy that expires on its own after `ttlSeconds`. */
  addHistory(userId: string, file: unknown, at: string, ttlSeconds: number): Promise<void>;
  /** Deletes the current copy and all history (FR-S7). */
  remove(userId: string): Promise<void>;
}

interface CurrentDoc {
  id: string;
  userId: string;
  kind: 'current';
  file: unknown;
  historyAt?: string;
}

const statusOf = (e: unknown) => (e as { code?: number; statusCode?: number })?.code ?? (e as { statusCode?: number })?.statusCode;

function mapError(e: unknown): never {
  const status = statusOf(e);
  if (status === 412 || status === 409) throw new PreconditionFailed();
  if (status === 429) throw new RateLimited();
  throw e;
}

/**
 * Cosmos DB container `userdata`, partition key `/userId`. The current copy has `id` = `userId`;
 * history copies have `id` = `history-<time>` and a time to live.
 */
export function cosmosStore(container: Container): DataStore {
  return {
    async read(userId) {
      try {
        const { resource, etag, statusCode } = await container.item(userId, userId).read<CurrentDoc>();
        if (statusCode === 404 || !resource) return null;
        return { version: etag ?? resource._etag, file: resource.file, historyAt: resource.historyAt };
      } catch (e) {
        if (statusOf(e) === 404) return null;
        return mapError(e);
      }
    },

    async save(userId, file, historyAt, condition) {
      const doc: CurrentDoc = { id: userId, userId, kind: 'current', file, ...(historyAt ? { historyAt } : {}) };
      try {
        const res =
          'create' in condition
            ? await container.items.create(doc)
            : await container.item(userId, userId).replace(doc, { accessCondition: { type: 'IfMatch', condition: condition.ifMatch } });
        return res.etag ?? res.resource!._etag;
      } catch (e) {
        return mapError(e);
      }
    },

    async addHistory(userId, file, at, ttlSeconds) {
      try {
        await container.items.upsert({ id: `history-${at}`, userId, kind: 'history', file, ttl: ttlSeconds });
      } catch (e) {
        mapError(e);
      }
    },

    async remove(userId) {
      try {
        const { resources } = await container.items
          .query<{ id: string }>('SELECT c.id FROM c', { partitionKey: userId })
          .fetchAll();
        for (const { id } of resources) await container.item(id, userId).delete();
      } catch (e) {
        if (statusOf(e) === 404) return;
        mapError(e);
      }
    },
  };
}
