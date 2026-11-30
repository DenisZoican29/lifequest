import { AppState, Platform } from 'react-native';
import { create } from 'zustand';

import { SyncEngine, type SyncState } from '@/sync/engine';
import { createSyncStorage } from '@/sync/sync-storage';

import { onLocalChange, useStore } from './store';

/** Sync status for the UI (Settings). */
export const useSync = create<SyncState>(() => ({ status: 'off' }));

/** "iPhone · Safari", "Windows · Chrome": names the device in GitHub's history. */
function deviceName(): string {
  if (Platform.OS !== 'web') return Platform.OS === 'ios' ? 'iPhone app' : 'Android app';
  const ua = globalThis.navigator?.userAgent ?? '';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'browser';
  const browser = /Edg\//.test(ua) ? 'Edge' : /(CriOS|Chrome)\//.test(ua) ? 'Chrome' : /(FxiOS|Firefox)\//.test(ua) ? 'Firefox'
    : /Safari\//.test(ua) ? 'Safari' : undefined;
  return browser ? `${os} · ${browser}` : os;
}

export const sync = new SyncEngine({
  storage: createSyncStorage(),
  transact: (change) => useStore.getState().transact(change),
  current: () => useStore.getState().snapshot,
  onState: (state) => useSync.setState(state, true),
  device: deviceName(),
});

/** While the app is open and visible, check GitHub this often for changes from other devices. */
const POLL_MS = 2 * 60_000;
let started = false;

/** Starts sync once the local data has loaded. Safe to call more than once. */
export function startSync() {
  if (started) return;
  started = true;
  onLocalChange(() => sync.schedule());
  void sync.start();

  const visible = () => (Platform.OS === 'web' ? globalThis.document?.visibilityState !== 'hidden' : AppState.currentState === 'active');
  // Coming back to the app (another tab, the home screen) picks up what other devices saved.
  if (Platform.OS === 'web') {
    globalThis.document?.addEventListener('visibilitychange', () => visible() && void sync.sync());
    globalThis.addEventListener?.('online', () => void sync.sync());
  } else {
    AppState.addEventListener('change', (s) => s === 'active' && void sync.sync());
  }
  setInterval(() => visible() && void sync.sync(), POLL_MS);
}
