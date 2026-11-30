import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';

import type { KeyValueStore } from './key-value';

/** iPhone / Android: a small SQLite file next to the app data. Metro picks the `.web.ts` file in the browser. */
export function createSyncStorage(): KeyValueStore {
  let db: Promise<SQLiteDatabase> | undefined;
  const ready = () =>
    (db ??= openDatabaseAsync('lifequest-sync.db').then(async (d) => {
      await d.execAsync('CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);');
      return d;
    }));
  return {
    async get<T>(key: string) {
      const row = await (await ready()).getFirstAsync<{ value: string }>('SELECT value FROM kv WHERE key = ?', [key]);
      return row ? (JSON.parse(row.value) as T) : undefined;
    },
    async set(key, value) {
      await (await ready()).runAsync('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)', [key, JSON.stringify(value)]);
    },
    async remove(key) {
      await (await ready()).runAsync('DELETE FROM kv WHERE key = ?', [key]);
    },
  };
}
