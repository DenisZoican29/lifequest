import { exchangeCodeAsync, type AuthRequest } from 'expo-auth-session';
import { create } from 'zustand';

import { CLOUD, DISCOVERY } from '@/config';
import type { Account, Tokens } from '@/sync/auth';
import { SyncError } from '@/sync/remote';

import { completeSignIn } from './sync';

/**
 * What the sign-in card shows after a sign-in finishes, including one that finished after the
 * page came back from the sign-in service (web), when the card that started it no longer exists.
 */
interface SignInOutcome {
  busy: boolean;
  /** Both this device and the cloud have data: ask "Combine both" or "Use the cloud copy" (FR-S2). */
  choose?: Account;
  /** Signed in and syncing. */
  connected?: Account;
  error?: string;
  /** Web: where to go once the app is showing again (the page the sign-in started from). */
  returnTo?: string;
}

export const useSignInOutcome = create<SignInOutcome>(() => ({ busy: false }));

const message = (e: unknown) => (e instanceof SyncError ? e.message : "Couldn't turn on sync. Please try again.");

/** Connects with fresh tokens and records the outcome for the card. */
export async function finishWithTokens(tokens: Tokens): Promise<void> {
  useSignInOutcome.setState({ busy: true, error: undefined, choose: undefined, connected: undefined });
  try {
    const result = await completeSignIn(tokens);
    useSignInOutcome.setState(result.kind === 'choose' ? { choose: result.account } : { connected: result.account });
  } catch (e) {
    useSignInOutcome.setState({ error: message(e) });
  } finally {
    useSignInOutcome.setState({ busy: false });
  }
}

const KEY = 'lifequest-sign-in';
const BASE = __DEV__ ? '' : '/lifequest';

interface Pending {
  state: string;
  codeVerifier: string;
  redirectUri: string;
  /** App route the sign-in started from, without the base path ("/settings"). */
  returnTo: string;
}

/**
 * Web: goes to the sign-in page in this same window (A6 §3). A popup isn't reliable in a
 * home-screen web app on iPhone. What is needed to finish (the PKCE verifier and the state) is kept
 * in this tab's session storage until the page comes back.
 */
export function startRedirectSignIn(request: AuthRequest, redirectUri: string): void {
  if (!request.url || !request.codeVerifier) throw new SyncError('auth', "Sign-in isn't ready yet. Try again.");
  const path = globalThis.location.pathname;
  const pending: Pending = {
    state: request.state,
    codeVerifier: request.codeVerifier,
    redirectUri,
    returnTo: (path.startsWith(BASE) ? path.slice(BASE.length) : path) || '/',
  };
  globalThis.sessionStorage.setItem(KEY, JSON.stringify(pending));
  globalThis.location.assign(request.url);
}

/**
 * Web, once local data has loaded and sync has started: if this page load is the sign-in service
 * sending the person back, swap the code for tokens and connect. Does nothing on any other load.
 */
export async function finishRedirectSignIn(): Promise<void> {
  const loc = globalThis.location;
  const params = new URLSearchParams(loc?.search ?? '');
  if (!params.has('code') && !params.has('error')) return;
  const raw = globalThis.sessionStorage?.getItem(KEY);
  if (!raw) return;
  globalThis.sessionStorage.removeItem(KEY);
  // The code must not stay in the address bar or the history.
  globalThis.history.replaceState(null, '', loc.pathname + loc.hash);

  const pending = JSON.parse(raw) as Pending;
  useSignInOutcome.setState({ returnTo: pending.returnTo });
  if (params.get('state') !== pending.state) {
    useSignInOutcome.setState({ error: "Signing in didn't finish. Try again." });
    return;
  }
  const code = params.get('code');
  if (!code) {
    // Cancelled on the sign-in page, or the service refused.
    const cancelled = params.get('error') === 'access_denied';
    if (!cancelled) useSignInOutcome.setState({ error: params.get('error_description')?.split('\r')[0] || "Signing in didn't work. Try again." });
    return;
  }
  let tokens: Tokens;
  useSignInOutcome.setState({ busy: true });
  try {
    tokens = await exchangeCodeAsync(
      { clientId: CLOUD.clientId, code, redirectUri: pending.redirectUri, extraParams: { code_verifier: pending.codeVerifier } },
      DISCOVERY,
    );
  } catch {
    useSignInOutcome.setState({ busy: false, error: "Signing in didn't finish. Try again." });
    return;
  }
  await finishWithTokens(tokens);
}
