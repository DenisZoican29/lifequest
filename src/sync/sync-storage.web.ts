import { Dexie, type Table } from 'dexie';

import type { KeyValueStore } from './key-value';

class SyncDB extends Dexie {
  kv!: Table<{ key: string; value: unknown }, string>;
  constructor() {
    super('lifequest-sync');
    this.version(1).stores({ kv: 'key' });
  }
}

/** Browser: a separate IndexedDB database, so the app data schema stays untouched. */
export function createSyncStorage(): KeyValueStore {
  const db = new SyncDB();
  return {
    async get<T>(key: string) {
      return (await db.kv.get(key))?.value as T | undefined;
    },
    async set(key, value) {
      await db.kv.put({ key, value });
    },
    async remove(key) {
      await db.kv.delete(key);
    },
  };
}
