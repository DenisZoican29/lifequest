import { refreshAsync } from 'expo-auth-session';
import { AppState, Platform } from 'react-native';
import { create } from 'zustand';

import { CLOUD, DISCOVERY } from '@/config';
import { Auth, type Account, type Tokens } from '@/sync/auth';
import { socialApi } from '@/social/api';
import { azureStore } from '@/sync/azure';
import { SyncEngine, type ConnectMode, type SyncState } from '@/sync/engine';
import { sessionApi } from '@/sync/session-api';

import { deviceStorage } from './device-storage';
import { loadSignInNudge, resetSignInNudge, restSignInNudge, useSignInNudge } from './sign-in-nudge';
import { onLocalChange, useStore } from './store';

/** Sync status for the UI (Settings, onboarding, Today). Until `loaded`, "off" can also mean "not read yet". */
export const useSync = create<SyncState & { loaded?: boolean }>(() => ({ status: 'off' }));

/** Signed out after closing Today's sign-in card: Settings keeps a dot until this device is backed up (FR-S8). */
export function useNotBackedUp(): boolean {
  const signedOut = useSync((s) => !!s.loaded && s.status === 'off');
  const closed = useSignInNudge((n) => (n.rest?.closed ?? 0) > 0);
  return signedOut && closed;
}

/** "iPhone · Safari", "Windows · Chrome": saved with each cloud copy. */
function deviceName(): string {
  if (Platform.OS !== 'web') return Platform.OS === 'ios' ? 'iPhone app' : 'Android app';
  const ua = globalThis.navigator?.userAgent ?? '';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'browser';
  const browser = /Edg\//.test(ua) ? 'Edge' : /(CriOS|Chrome)\//.test(ua) ? 'Chrome' : /(FxiOS|Firefox)\//.test(ua) ? 'Firefox'
    : /Safari\//.test(ua) ? 'Safari' : undefined;
  return browser ? `${os} · ${browser}` : os;
}

/** The signed-in session: a LifeQuest pass that stays on this device (docs/spec-azure-sync.md §3a). */
export const auth = new Auth(deviceStorage, {
  api: sessionApi(),
  device: deviceName(),
  // Only to upgrade a sign-in stored before passes, without asking for a new email code.
  refresh: (refreshToken) => refreshAsync({ clientId: CLOUD.clientId, refreshToken, scopes: [...CLOUD.scopes] }, DISCOVERY),
});

export const sync = new SyncEngine({
  storage: deviceStorage,
  transact: (change) => useStore.getState().transact(change),
  current: () => useStore.getState().snapshot,
  onState: (state) => useSync.setState({ ...state, loaded: true }, true),
  device: deviceName(),
  remote: () => azureStore(() => auth.getAccessToken()),
});

export type SignInResult =
  | { kind: 'connected'; account: Account }
  /** Both this device and the cloud have data: ask "Combine both" or "Use the cloud copy" (FR-S2). */
  | { kind: 'choose'; account: Account };

/**
 * After the sign-in page returns: stores the tokens, then connects this device. Signing in again as
 * the same account (FR-S5) just resumes syncing. On failure the sign-in is dropped and the error
 * thrown, so the card can show it and offer to try again.
 */
export async function completeSignIn(tokens: Tokens): Promise<SignInResult> {
  const account = await auth.signIn(tokens);
  try {
    const current = sync.account;
    if (current?.userId === account.userId) {
      await sync.sync();
      return { kind: 'connected', account };
    }
    if (current) await sync.disconnect();
    const { remoteHasData, localHasData } = await sync.probe();
    if (remoteHasData && localHasData) return { kind: 'choose', account };
    await sync.connect(account, 'merge');
    return { kind: 'connected', account };
  } catch (e) {
    if (!sync.connected) await auth.signOut();
    throw e;
  }
}

/** The answer to FR-S2's question. */
export async function finishConnect(account: Account, mode: ConnectMode): Promise<void> {
  try {
    await sync.connect(account, mode);
  } catch (e) {
    await auth.signOut();
    throw e;
  }
}

/**
 * Stops syncing and forgets the sign-in. Data stays on this device and in the cloud (FR-S4). It was a
 * choice, so Today doesn't ask to sign in again right away (FR-S8).
 */
export async function signOut(): Promise<void> {
  await restSignInNudge();
  await cancelSignIn();
}

/** Drops a sign-in the person didn't finish. Today's card stays: they were trying to sign in. */
export async function cancelSignIn(): Promise<void> {
  await sync.disconnect();
  await auth.signOut();
}

/**
 * Signs every device out of this account, this one included. Fails (and changes nothing) when the
 * cloud can't be reached, so the person isn't told it worked when the other devices are still in.
 */
export async function signOutEverywhere(): Promise<void> {
  await auth.signOutEverywhere();
  await restSignInNudge();
  await sync.disconnect();
}

/**
 * "Delete all data" (FR-S6): when signed in, deletes the cloud copy and its history first and signs
 * out, then erases this device. If the cloud can't be reached nothing is erased and the error is
 * thrown, so the data is never left half deleted.
 */
export async function deleteAllData(): Promise<void> {
  if (sync.connected) {
    // Friends data too: the account name, connections and shared activity (spec: data boundary).
    await socialApi(() => auth.getAccessToken()).deleteMe();
    await sync.deleteCloudData();
  }
  else await sync.disconnect();
  await auth.signOut();
  await useStore.getState().eraseAll();
  await resetSignInNudge();
}

/** While the app is open and visible, check this often for changes from other devices. */
const POLL_MS = 2 * 60_000;
let started = false;

/** Starts sync once the local data has loaded. Safe to call more than once. */
export function startSync() {
  if (started) return;
  started = true;
  onLocalChange(() => sync.schedule());
  void sync.start();
  void loadSignInNudge();

  const visible = () => (Platform.OS === 'web' ? globalThis.document?.visibilityState !== 'hidden' : AppState.currentState === 'active');
  // Leaving the app saves a change still waiting for its sync, instead of on the next open.
  const flush = () => sync.pending && void sync.sync();
  if (Platform.OS === 'web') {
    // Coming back (another tab, the home screen) picks up what other devices saved.
    globalThis.document?.addEventListener('visibilitychange', () => (visible() ? void sync.sync() : flush()));
    globalThis.addEventListener?.('pagehide', flush);
    globalThis.addEventListener?.('online', () => void sync.sync());
  } else {
    AppState.addEventListener('change', (s) => (s === 'active' ? void sync.sync() : flush()));
  }
  setInterval(() => visible() && void sync.sync(), POLL_MS);
}
