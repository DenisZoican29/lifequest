/** Where the synced copy lives (addendum A6: the Azure API). */

export interface RemoteFile {
  /** The copy's version (Cosmos DB's ETag). Saving needs it, so a stale save is refused. */
  version: string;
  data: unknown;
}

export interface RemoteStore {
  /** `null` means nothing has been saved yet. */
  read(): Promise<RemoteFile | null>;
  /** Returns the new version. Throws a `SyncError` with code `conflict` if the copy changed since `version`. */
  write(data: unknown, version: string | undefined): Promise<string>;
  /** Deletes the cloud copy and its history (FR-S7). */
  remove(): Promise<void>;
}

export type SyncErrorCode =
  /** Signed out or the sign-in expired: sync pauses until the user signs in again (FR-S5). */
  | 'auth'
  | 'forbidden'
  | 'conflict'
  | 'too-large'
  | 'rate-limit'
  | 'network'
  | 'invalid'
  | 'server'
  /** The sync would remove most of the data; it waits for the user (`SyncEngine.resolveLargeDelete`). */
  | 'large-delete';

export class SyncError extends Error {
  constructor(readonly code: SyncErrorCode, message: string) {
    super(message);
    this.name = 'SyncError';
  }
}
