/** Small device-only storage for sync: the connection and the last agreed data. Never synced. */
export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
}

export class MemoryKeyValue implements KeyValueStore {
  private map = new Map<string, string>();
  async get<T>(key: string) {
    const v = this.map.get(key);
    return v === undefined ? undefined : (JSON.parse(v) as T);
  }
  async set(key: string, value: unknown) {
    this.map.set(key, JSON.stringify(value));
  }
  async remove(key: string) {
    this.map.delete(key);
  }
}
