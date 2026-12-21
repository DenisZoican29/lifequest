import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { create } from 'zustand';

import { socialApi, FriendsError, type ActivityEvent, type MyAccount, type People, type Sharing } from '@/social/api';
import { SHARE_DELAY_MS, shareCandidates, weekStartIso } from '@/social/feed';
import { toLocalDate } from '@/domain/dates';

import { useStore } from './store';
import { auth, useSync } from './sync';

/**
 * Friends state (docs/spec-friends-activity.md). Held in memory for this session only and cleared
 * on sign-out or account switch. The feed covers the viewer's current week.
 */
export type FriendsPhase = 'signed-out' | 'loading' | 'ready' | 'error';

interface FriendsState {
  phase: FriendsPhase;
  /** Whose data this is (the signed-in account's user ID). */
  owner?: string;
  /** `null` = signed in but no account name yet. */
  me?: MyAccount | null;
  people: People;
  events: ActivityEvent[];
  /** When the people and feed were last loaded successfully. */
  refreshedAt?: string;
  /** The last refresh failed: offline, or a server error. The saved feed stays visible. */
  refreshError?: { offline: boolean; message: string };
  refreshing: boolean;
}

const EMPTY_PEOPLE: People = { friends: [], received: [], sent: [] };
const initial = (): FriendsState => ({ phase: 'signed-out', people: EMPTY_PEOPLE, events: [], refreshing: false });

export const useFriends = create<FriendsState>(() => initial());

export const friendsApi = socialApi(() => auth.getAccessToken());

const message = (e: unknown) => (e instanceof FriendsError ? e.message : 'Something went wrong. Try again.');

/** Clears everything Friends shows (sign-out, account switch). */
export function resetFriends() {
  useFriends.setState(initial(), true);
  published.clear();
}

/**
 * Loads the account, people and this week's feed. Keeps what was shown if it fails, labelled
 * with the last successful refresh (spec: Loading and recovery).
 */
export async function refreshFriends(): Promise<void> {
  const account = useSync.getState().account;
  if (!account) return resetFriends();
  const state = useFriends.getState();
  if (state.owner && state.owner !== account.userId) resetFriends();
  if (useFriends.getState().refreshing) return;
  useFriends.setState({ refreshing: true, owner: account.userId, ...(useFriends.getState().phase === 'signed-out' ? { phase: 'loading' } : {}) });
  try {
    const { account: me } = await friendsApi.me();
    if (!me) {
      useFriends.setState({ me: null, people: EMPTY_PEOPLE, events: [], phase: 'ready', refreshedAt: new Date().toISOString(), refreshError: undefined });
      return;
    }
    const today = toLocalDate(new Date());
    const [people, feed] = await Promise.all([friendsApi.people(), friendsApi.feed(weekStartIso(today))]);
    if (useSync.getState().account?.userId !== account.userId) return; // switched meanwhile
    useFriends.setState({ me, people, events: feed.events, phase: 'ready', refreshedAt: new Date().toISOString(), refreshError: undefined });
    void publishShares();
  } catch (e) {
    const offline = e instanceof FriendsError && e.code === 'network';
    if (e instanceof FriendsError && e.code === 'auth') {
      useFriends.setState({ ...initial(), owner: account.userId, phase: 'signed-out' });
      return;
    }
    useFriends.setState((s) => ({
      refreshError: { offline, message: message(e) },
      phase: s.refreshedAt ? 'ready' : 'error',
    }));
  } finally {
    useFriends.setState({ refreshing: false });
  }
}

/** Runs a change, then reloads people and feed. Throws a `FriendsError` for the screen to show. */
export async function friendsAction<T>(run: () => Promise<T>): Promise<T> {
  const result = await run();
  await refreshFriends();
  return result;
}

/** Saves the sharing choices and starts sharing new actions right away. */
export async function saveSharing(sharing: Partial<Sharing>): Promise<void> {
  const { sharing: saved } = await friendsApi.saveSharing(sharing);
  useFriends.setState((s) => (s.me ? { me: { ...s.me, sharing: saved } } : {}));
  void publishShares();
}

/** Adds or removes the viewer's cheer, showing it at once and restoring it if the update fails. */
export async function toggleCheer(event: ActivityEvent): Promise<void> {
  const on = !event.cheered;
  const patch = (cheered: boolean, cheers: number) =>
    useFriends.setState((s) => ({ events: s.events.map((e) => (e.id === event.id ? { ...e, cheered, cheers } : e)) }));
  patch(on, Math.max(0, event.cheers + (on ? 1 : -1)));
  try {
    const res = await friendsApi.cheer(event.person.name, event.id, on);
    patch(res.cheered, res.cheers);
  } catch (e) {
    patch(event.cheered, event.cheers);
    throw e;
  }
}

// ---------------------------------------------------------------- sharing this account's actions

/** Event IDs already sent this session (the server also deduplicates, across devices too). */
const published = new Set<string>();
let publishing = false;

async function eventId(userId: string, key: string): Promise<string> {
  const hex = await digestStringAsync(CryptoDigestAlgorithm.SHA256, `lifequest:${userId}:${key}`);
  return hex.slice(0, 32);
}

/**
 * Sends new opted-in actions (quest completions, goals reached) as shared events. Only an opaque
 * ID, the kind, the quest type, the time and, if chosen, the title leave the device.
 */
export async function publishShares(): Promise<void> {
  const { me, owner } = useFriends.getState();
  const account = useSync.getState().account;
  if (!me || !account || owner !== account.userId || publishing) return;
  if (!me.sharing.completions && !me.sharing.milestones) return;
  publishing = true;
  try {
    for (const c of shareCandidates(useStore.getState().snapshot, me.sharing, new Date())) {
      const id = await eventId(account.userId, c.key);
      if (published.has(id)) continue;
      await friendsApi.publish({ id, kind: c.kind, questType: c.questType, title: c.title, occurredAt: c.occurredAt });
      published.add(id);
    }
  } catch {
    // Offline or a server problem: the next change or refresh tries again.
  } finally {
    publishing = false;
  }
}

let started = false;

/** Keeps Friends in step with the signed-in account and shares new actions after local changes. */
export function startFriends() {
  if (started) return;
  started = true;
  let account = useSync.getState().account?.userId;
  useSync.subscribe((s) => {
    const next = s.account?.userId;
    if (next === account) return;
    account = next;
    resetFriends();
    if (next) void refreshFriends();
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  useStore.subscribe((s, prev) => {
    if (s.snapshot === prev.snapshot) return;
    clearTimeout(timer);
    timer = setTimeout(() => void publishShares(), SHARE_DELAY_MS + 500);
  });
  if (account) void refreshFriends();
}
