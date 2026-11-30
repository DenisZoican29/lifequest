import { emptySnapshot, type Snapshot } from '../domain/types';
import type { Account } from './auth';
import type { KeyValueStore } from './key-value';
import { adoptRemote, hasData, isLargeDelete, mergeSnapshots, removedRecords, sameData, shared, toSnapshot } from './merge';
import { SyncError, type RemoteStore, type SyncErrorCode } from './remote';

/** This device's sync connection: the signed-in account (addendum A6). */
export interface SyncConfig {
  account: Account;
  connectedAt: string;
}

export type SyncStatus = 'off' | 'idle' | 'syncing' | 'error';

export interface SyncState {
  status: SyncStatus;
  /** Who this device syncs as, while connected. */
  account?: Account;
  lastSyncedAt?: string;
  error?: string;
  errorCode?: SyncErrorCode;
}

/** `merge` keeps everything from both sides; `adopt` replaces this device's data with the cloud copy. */
export type ConnectMode = 'merge' | 'adopt';

/** The two answers to a sync that would remove most of the data. */
export type LargeDeleteChoice = 'keep-all' | 'delete';

/** `keep-all` merges as if nothing had ever been deleted, so every record on either side stays. */
type Mode = ConnectMode | 'keep-all';

const FORMAT = 'lifequest-sync';
const VERSION = 1;

interface SyncFile {
  format: typeof FORMAT;
  version: number;
  savedAt: string;
  device: string;
  data: Snapshot;
  /**
   * When someone last confirmed a large removal ("Remove them"). Carried forward on every save, so
   * other devices accept that removal instead of asking again, as long as it was confirmed after
   * their own last sync.
   */
  largeRemovalConfirmedAt?: string;
}

export interface SyncDeps {
  storage: KeyValueStore;
  /** Runs inside the app's write queue: gets the data as it is now and returns what it should become. */
  transact(change: (local: Snapshot) => Snapshot): Promise<void>;
  /** The data as it is now (only read, to decide whether to ask before connecting). */
  current(): Snapshot;
  onState(state: SyncState): void;
  /** Short device name saved with each copy ("iPhone · Safari"). */
  device: string;
  /** The cloud copy, reached as the signed-in account. */
  remote: () => RemoteStore;
  now?: () => Date;
}

const KEY = { config: 'config', base: 'base', last: 'lastSyncedAt' } as const;
const MAX_ATTEMPTS = 3;
/** A steady stream of edits still syncs at least this often. */
const MAX_WAIT_MS = 10_000;

/**
 * Keeps this device and the cloud copy in step (addenda A5 and A6). One sync: read the cloud copy,
 * merge it with this device's data (see `merge.ts`), apply the result here, and save it back if it
 * differs. Syncs never overlap; one asked for during another runs right after it.
 */
export class SyncEngine {
  private config?: SyncConfig;
  private state: SyncState = { status: 'off' };
  private running?: Promise<void>;
  private again = false;
  private timer?: ReturnType<typeof setTimeout>;
  private firstPendingAt?: number;

  constructor(private readonly deps: SyncDeps) {}

  private get now() {
    return (this.deps.now ?? (() => new Date()))();
  }

  private emit(next: SyncState) {
    this.state = next;
    this.deps.onState(next);
  }

  get connected() {
    return !!this.config;
  }

  get account(): Account | undefined {
    return this.config?.account;
  }

  /** Loads a saved connection and syncs once. */
  async start(): Promise<void> {
    const saved = await this.deps.storage.get<Partial<SyncConfig>>(KEY.config);
    // A connection saved by GitHub sync (A5) has no account: this device starts signed out, and its
    // data stays and is uploaded at the next sign-in (A6 §9).
    if (saved && !saved.account?.userId) {
      await Promise.all([KEY.config, KEY.base].map((k) => this.deps.storage.remove(k)));
    }
    this.config = saved?.account?.userId ? (saved as SyncConfig) : undefined;
    if (!this.config) return this.emit({ status: 'off' });
    this.emit({ status: 'idle', account: this.config.account, lastSyncedAt: await this.deps.storage.get<string>(KEY.last) });
    await this.sync();
  }

  /** After signing in: whether both sides already have data, to decide whether to ask first. */
  async probe(): Promise<{ remoteHasData: boolean; localHasData: boolean }> {
    const file = await this.deps.remote().read();
    return {
      remoteHasData: !!file && hasData(this.decode(file.data)),
      localHasData: hasData(this.deps.current()),
    };
  }

  /** Saves the connection and runs the first sync. On failure nothing is kept and the error is thrown. */
  async connect(account: Account, mode: ConnectMode): Promise<void> {
    await this.settle();
    const config: SyncConfig = { account, connectedAt: this.now.toISOString() };
    await this.deps.storage.remove(KEY.base);
    this.config = config;
    // Quiet: the status stays "off" until the first sync worked, so the sign-in card keeps its error.
    const first = this.once(mode, true);
    this.running = first.catch(() => undefined).finally(() => (this.running = undefined));
    try {
      await first;
      await this.deps.storage.set(KEY.config, config);
      this.emit({ status: 'idle', account, lastSyncedAt: await this.deps.storage.get<string>(KEY.last) });
    } catch (e) {
      this.config = undefined;
      await this.deps.storage.remove(KEY.base);
      throw e;
    }
  }

  /** Stops syncing on this device. Its data and the cloud copy both stay. */
  async disconnect(): Promise<void> {
    clearTimeout(this.timer);
    this.firstPendingAt = undefined;
    await this.settle();
    this.config = undefined;
    await Promise.all([KEY.config, KEY.base, KEY.last].map((k) => this.deps.storage.remove(k)));
    this.emit({ status: 'off' });
  }

  /** Deletes the cloud copy and its history, then stops syncing (FR-S7). This device's data stays. */
  async deleteCloudData(): Promise<void> {
    await this.settle();
    await this.deps.remote().remove();
    await this.disconnect();
  }

  /**
   * Syncs a little after a local change, so a burst of edits becomes one save. Edits that keep
   * coming still sync at least every `MAX_WAIT_MS`.
   */
  schedule(delayMs = 2000): void {
    if (!this.config) return;
    const now = Date.now();
    this.firstPendingAt ??= now;
    const wait = Math.max(0, Math.min(delayMs, this.firstPendingAt + MAX_WAIT_MS - now));
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.sync(), wait);
  }

  /** Whether a local change is waiting to be synced. */
  get pending(): boolean {
    return this.firstPendingAt !== undefined;
  }

  /** Syncs now. Errors end up in the state (shown in Settings), never thrown. */
  sync(): Promise<void> {
    if (!this.config) return Promise.resolve();
    clearTimeout(this.timer);
    this.firstPendingAt = undefined;
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        try {
          await this.once('merge');
        } catch (e) {
          this.fail(e);
          break;
        }
      } while (this.again && this.config);
    })().finally(() => (this.running = undefined));
    return this.running;
  }

  /**
   * Answers a sync that stopped because it would remove most of the data: `keep-all` brings back
   * everything either side still has, `delete` applies the removals.
   */
  async resolveLargeDelete(choice: LargeDeleteChoice): Promise<void> {
    await this.settle();
    if (!this.config) return;
    this.running = this.once(choice === 'keep-all' ? 'keep-all' : 'merge', false, choice === 'delete')
      .catch((e) => this.fail(e))
      .finally(() => (this.running = undefined));
    return this.running;
  }

  /** Waits for a sync in progress. */
  async settle(): Promise<void> {
    while (this.running) await this.running.catch(() => undefined);
  }

  private fail(e: unknown) {
    const err = e instanceof SyncError ? e : new SyncError('server', 'Sync failed. It will try again later.');
    if (!(e instanceof SyncError)) console.error('[LifeQuest] sync failed', e);
    this.emit({ ...this.state, status: 'error', error: err.message, errorCode: err.code });
  }

  private decode(data: unknown): Snapshot {
    const file = data as Partial<SyncFile> | null;
    if (!file || file.format !== FORMAT) throw new SyncError('invalid', "The cloud copy isn't LifeQuest sync data.");
    if (typeof file.version !== 'number' || file.version > VERSION) {
      throw new SyncError('invalid', 'The cloud copy was saved by a newer version of LifeQuest. Update the app on this device.');
    }
    try {
      return toSnapshot(file.data);
    } catch {
      throw new SyncError('invalid', "The cloud copy isn't LifeQuest sync data.");
    }
  }

  private async once(mode: Mode, quiet = false, allowLargeDelete = false): Promise<void> {
    const config = this.config;
    if (!config) return;
    const store = this.deps.remote();
    if (!quiet) this.emit({ ...this.state, status: 'syncing', account: config.account });

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const file = await store.read();
      const remote = file ? this.decode(file.data) : undefined;
      const base = toSnapshot((await this.deps.storage.get(KEY.base)) ?? emptySnapshot());
      const confirmedAt = (file?.data as Partial<SyncFile> | undefined)?.largeRemovalConfirmedAt;
      const lastSynced = await this.deps.storage.get<string>(KEY.last);
      // A large removal coming from the cloud that someone confirmed after this device last synced.
      const remoteRemovalConfirmed = !!confirmedAt && (!lastSynced || confirmedAt > lastSynced);
      let merged: Snapshot | undefined;
      let blocked: { removed: number; total: number } | undefined;
      await this.deps.transact((local) => {
        // This device's data vanished (cleared storage, a failed upgrade) while the record of the
        // last sync survived. Without this, "gone here, unchanged there" would read as the user
        // deleting everything, and the deletion would spread to the cloud and every other device.
        const vanished = !hasData(local) && hasData(base);
        if (vanished) console.warn('[LifeQuest] local data is empty but was synced before: downloading the synced copy');
        const from = mode === 'keep-all' || vanished ? emptySnapshot() : base;
        const next = !remote ? local : mode === 'adopt' ? adoptRemote(local, remote) : mergeSnapshots(from, local, remote);
        // Adopting the cloud copy is the user's explicit choice; every other merge that would wipe
        // most of either side waits for the user instead of being applied and saved.
        if (!allowLargeDelete && mode !== 'adopt') {
          const localLoses = isLargeDelete(local, next) && !remoteRemovalConfirmed;
          const side = localLoses ? local : remote && isLargeDelete(remote, next) ? remote : undefined;
          if (side) {
            blocked = removedRecords(side, next);
            return local;
          }
        }
        merged = next;
        return next;
      });
      if (blocked) {
        throw new SyncError(
          'large-delete',
          `This sync would remove ${blocked.removed} of your ${blocked.total} saved items. Nothing was changed. Choose below whether to keep everything or remove them.`,
        );
      }
      if (!merged || this.config !== config) return;

      if (!remote || !sameData(merged, remote)) {
        const savedAt = this.now.toISOString();
        const out: SyncFile = { format: FORMAT, version: VERSION, savedAt, device: this.deps.device, data: shared(merged) };
        const carried = allowLargeDelete ? savedAt : confirmedAt;
        if (carried) out.largeRemovalConfirmedAt = carried;
        try {
          await store.write(out, file?.version);
        } catch (e) {
          // Another device saved in between: read its version and merge again.
          if (e instanceof SyncError && e.code === 'conflict') continue;
          throw e;
        }
      }
      if (this.config !== config) return;
      const at = this.now.toISOString();
      await this.deps.storage.set(KEY.base, shared(merged));
      await this.deps.storage.set(KEY.last, at);
      if (!quiet) this.emit({ status: 'idle', account: config.account, lastSyncedAt: at });
      return;
    }
    throw new SyncError('conflict', 'Another device kept saving at the same time. Sync will try again shortly.');
  }
}
