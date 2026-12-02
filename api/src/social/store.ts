import type { Container, Database } from '@azure/cosmos';

/**
 * Friends data (docs/spec-friends-activity.md, "Data boundary"). Kept apart from the private sync
 * documents: account names, one document per pair of people, sharing choices and a small
 * projection of shared events. Nothing here is copied from anyone's sync document.
 */

export interface Sharing {
  completions: boolean;
  /** When quest completions were last turned on: earlier completions stay private. */
  completionsSince?: string;
  milestones: boolean;
  milestonesSince?: string;
  /** Show quest titles on visible completions. */
  titles: boolean;
}

export interface Account {
  /** The user's object ID (`oid`). */
  id: string;
  /** Normalized, unique, fixed once claimed. */
  name: string;
  displayName: string;
  createdAt: string;
  sharing: Sharing;
  /** Friends whose activity this account has muted. */
  muted: string[];
}

export type PairStatus = 'pending' | 'friends' | 'declined';

/** One document per two accounts (`id` = both IDs sorted, joined by "|"), so accepting is one write. */
export interface Pair {
  id: string;
  members: [string, string];
  status: PairStatus;
  /** Who sent the request. */
  from: string;
  createdAt: string;
  acceptedAt?: string;
  declinedAt?: string;
}

export type EventKind = 'quest' | 'milestone';

export interface ShareEvent {
  /** Opaque ID made by the owner's app (deduplicates the same action seen on several devices). */
  id: string;
  ownerId: string;
  kind: EventKind;
  questType?: 'main' | 'side';
  /** Only stored when the owner shared titles at the time; hidden again if they turn titles off. */
  title?: string;
  occurredAt: string;
  /** Viewer IDs: one cheer per viewer. */
  cheers: string[];
}

export interface Versioned<T> {
  doc: T;
  etag: string;
}

export class Conflict extends Error {
  constructor(message = 'Changed in the meantime.') {
    super(message);
    this.name = 'Conflict';
  }
}

export interface SocialStore {
  getAccount(id: string): Promise<Account | null>;
  getAccounts(ids: string[]): Promise<Account[]>;
  /** Creates the account; throws `Conflict` if it exists. */
  createAccount(account: Account): Promise<void>;
  saveAccount(account: Account): Promise<void>;
  deleteAccount(id: string): Promise<void>;

  /** Reserves a normalized name atomically; throws `Conflict` when someone holds it. */
  claimName(name: string, userId: string): Promise<void>;
  nameOwner(name: string): Promise<string | null>;
  releaseName(name: string): Promise<void>;

  getPair(id: string): Promise<Versioned<Pair> | null>;
  /** Throws `Conflict` if a document for this pair exists. */
  createPair(pair: Pair): Promise<void>;
  /** Throws `Conflict` if the pair changed since `etag`. */
  replacePair(pair: Pair, etag: string): Promise<void>;
  deletePair(id: string): Promise<void>;
  pairsOf(userId: string): Promise<Pair[]>;

  /** Stores the event once; an existing ID is left as it is. */
  addEvent(event: ShareEvent): Promise<void>;
  getEvent(ownerId: string, id: string): Promise<Versioned<ShareEvent> | null>;
  replaceEvent(event: ShareEvent, etag: string): Promise<void>;
  eventsOf(ownerIds: string[], from: string): Promise<ShareEvent[]>;
  deleteEventsOf(ownerId: string): Promise<void>;
}

export const pairId = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

const statusOf = (e: unknown) => (e as { code?: number; statusCode?: number })?.code ?? (e as { statusCode?: number })?.statusCode;

function rethrow(e: unknown): never {
  const status = statusOf(e);
  if (status === 409 || status === 412) throw new Conflict();
  throw e;
}

type Stored<T> = T & { _etag?: string; _rid?: string; _self?: string; _ts?: number; _attachments?: string };
function clean<T>(doc: Stored<T>): T {
  const { _etag, _rid, _self, _ts, _attachments, ...rest } = doc as Stored<T> & Record<string, unknown>;
  void _etag; void _rid; void _self; void _ts; void _attachments;
  return rest as T;
}

async function read<T>(c: Container, id: string, pk: string): Promise<Versioned<T> | null> {
  try {
    const { resource, etag } = await c.item(id, pk).read<Stored<T>>();
    if (!resource) return null;
    return { doc: clean<T>(resource), etag: etag ?? resource._etag ?? '' };
  } catch (e) {
    if (statusOf(e) === 404) return null;
    return rethrow(e);
  }
}

async function remove(c: Container, id: string, pk: string): Promise<void> {
  try {
    await c.item(id, pk).delete();
  } catch (e) {
    if (statusOf(e) !== 404) rethrow(e);
  }
}

/** Cosmos DB containers `accounts`, `names`, `pairs` (partition key `/id`) and `events` (`/ownerId`, 30-day TTL). */
export function cosmosSocialStore(db: Database): SocialStore {
  const accounts = db.container('accounts');
  const names = db.container('names');
  const pairs = db.container('pairs');
  const events = db.container('events');

  return {
    async getAccount(id) {
      return (await read<Account>(accounts, id, id))?.doc ?? null;
    },
    async getAccounts(ids) {
      if (ids.length === 0) return [];
      const { resources } = await accounts.items
        .query<Stored<Account>>({ query: 'SELECT * FROM c WHERE ARRAY_CONTAINS(@ids, c.id)', parameters: [{ name: '@ids', value: ids }] })
        .fetchAll();
      return resources.map((r) => clean<Account>(r));
    },
    async createAccount(account) {
      try {
        await accounts.items.create(account);
      } catch (e) {
        rethrow(e);
      }
    },
    async saveAccount(account) {
      await accounts.items.upsert(account);
    },
    async deleteAccount(id) {
      await remove(accounts, id, id);
    },

    async claimName(name, userId) {
      try {
        await names.items.create({ id: name, userId });
      } catch (e) {
        rethrow(e);
      }
    },
    async nameOwner(name) {
      return (await read<{ id: string; userId: string }>(names, name, name))?.doc.userId ?? null;
    },
    async releaseName(name) {
      await remove(names, name, name);
    },

    async getPair(id) {
      return read<Pair>(pairs, id, id);
    },
    async createPair(pair) {
      try {
        await pairs.items.create(pair);
      } catch (e) {
        rethrow(e);
      }
    },
    async replacePair(pair, etag) {
      try {
        await pairs.item(pair.id, pair.id).replace(pair, { accessCondition: { type: 'IfMatch', condition: etag } });
      } catch (e) {
        rethrow(e);
      }
    },
    async deletePair(id) {
      await remove(pairs, id, id);
    },
    async pairsOf(userId) {
      const { resources } = await pairs.items
        .query<Stored<Pair>>({ query: 'SELECT * FROM c WHERE ARRAY_CONTAINS(c.members, @me)', parameters: [{ name: '@me', value: userId }] })
        .fetchAll();
      return resources.map((r) => clean<Pair>(r));
    },

    async addEvent(event) {
      try {
        await events.items.create(event);
      } catch (e) {
        if (statusOf(e) !== 409) throw e;
      }
    },
    async getEvent(ownerId, id) {
      return read<ShareEvent>(events, id, ownerId);
    },
    async replaceEvent(event, etag) {
      try {
        await events.item(event.id, event.ownerId).replace(event, { accessCondition: { type: 'IfMatch', condition: etag } });
      } catch (e) {
        rethrow(e);
      }
    },
    async eventsOf(ownerIds, from) {
      if (ownerIds.length === 0) return [];
      const { resources } = await events.items
        .query<Stored<ShareEvent>>({
          query: 'SELECT * FROM c WHERE ARRAY_CONTAINS(@owners, c.ownerId) AND c.occurredAt >= @from ORDER BY c.occurredAt DESC OFFSET 0 LIMIT 300',
          parameters: [{ name: '@owners', value: ownerIds }, { name: '@from', value: from }],
        })
        .fetchAll();
      return resources.map((r) => clean<ShareEvent>(r));
    },
    async deleteEventsOf(ownerId) {
      const { resources } = await events.items
        .query<{ id: string }>({ query: 'SELECT c.id FROM c', parameters: [] }, { partitionKey: ownerId })
        .fetchAll();
      for (const { id } of resources) await remove(events, id, ownerId);
    },
  };
}
