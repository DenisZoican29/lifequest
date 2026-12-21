import { createSyncStorage } from '@/sync/sync-storage';

/** What belongs to this device only: the sync connection, its sign-in and the sign-in card's rest. Never synced. */
export const deviceStorage = createSyncStorage();
