import { exchangeCodeAsync, makeRedirectUri, ResponseType, useAuthRequest } from 'expo-auth-session';
import { Platform } from 'react-native';

import { CLOUD, DISCOVERY } from '@/config';
import { startRedirectSignIn } from '@/state/sign-in';
import type { Tokens } from '@/sync/auth';
import { SyncError } from '@/sync/remote';

/** Where the iPhone and Android apps receive the sign-in result (registered as a mobile redirect URI). */
export const NATIVE_REDIRECT_PATH = 'auth';

/**
 * Where the sign-in page sends people back. It must match a redirect URI registered on the app
 * registration exactly (A6 §7):
 * - web: the site root on GitHub Pages, or the dev server root (single-page app platform);
 * - iPhone and Android: `lifequest://auth` (mobile platform, which also gives 90-day refresh tokens).
 */
export function redirectUri(): string {
  if (Platform.OS === 'web') return `${globalThis.location.origin}${__DEV__ ? '' : '/lifequest'}/`;
  return makeRedirectUri({ scheme: 'lifequest', path: NATIVE_REDIRECT_PATH });
}

/**
 * Which page of the sign-in service opens:
 * - `sign-in` always asks for an email, even when the service still remembers someone in this
 *   browser, so a first sign-in never quietly connects the wrong account;
 * - `create` opens the "Create account" page directly, for people new to LifeQuest;
 * - `resume` ("Sign in again") reuses the remembered session when there is one.
 */
export type SignInPage = 'sign-in' | 'create' | 'resume';

const PROMPT: Record<SignInPage, string | undefined> = { 'sign-in': 'login', create: 'create', resume: undefined };

/**
 * Sign-in with an email code (A6 §3): authorization code flow with PKCE, no client secret. The
 * request is prepared ahead and `ready` turns true once it is.
 * - Web: the sign-in page opens in this same window and comes back to the app, which finishes in
 *   `finishRedirectSignIn` (a popup isn't reliable in a home-screen web app on iPhone).
 * - iPhone and Android: the system sign-in sheet opens and the tokens come straight back.
 */
export function useSignIn(page: SignInPage = 'sign-in') {
  const uri = redirectUri();
  const prompt = PROMPT[page];
  const [request, , promptAsync] = useAuthRequest(
    {
      clientId: CLOUD.clientId,
      scopes: [...CLOUD.scopes],
      redirectUri: uri,
      usePKCE: true,
      responseType: ResponseType.Code,
      // Passed as a raw parameter: expo-auth-session's Prompt list has no "create".
      ...(prompt ? { extraParams: { prompt } } : {}),
    },
    DISCOVERY,
  );

  /**
   * Runs the sign-in. Returns the tokens, or `null` if the person closed the sign-in sheet. On the
   * web it leaves the page instead and returns `null`.
   */
  async function signIn(): Promise<Tokens | null> {
    if (!request) return null;
    if (Platform.OS === 'web') {
      startRedirectSignIn(request, uri);
      return null;
    }
    const result = await promptAsync();
    if (result.type === 'error') {
      throw new SyncError('auth', result.error?.description || "Signing in didn't work. Try again.");
    }
    if (result.type !== 'success' || !result.params.code) return null;
    try {
      return await exchangeCodeAsync(
        { clientId: CLOUD.clientId, code: result.params.code, redirectUri: uri, extraParams: { code_verifier: request.codeVerifier ?? '' } },
        DISCOVERY,
      );
    } catch {
      throw new SyncError('auth', "Signing in didn't finish. Try again.");
    }
  }

  return { ready: !!request, signIn };
}
