import { exchangeCodeAsync, makeRedirectUri, Prompt, ResponseType, useAuthRequest } from 'expo-auth-session';
import { Platform } from 'react-native';

import { CLOUD, DISCOVERY } from '@/config';
import type { Tokens } from '@/sync/auth';
import { SyncError } from '@/sync/remote';

/**
 * Where the sign-in page sends people back. It must match a redirect URI registered on the app
 * registration exactly (A6 §7): the site root on GitHub Pages, the server root in development.
 */
export function redirectUri(): string {
  if (Platform.OS === 'web') return `${globalThis.location.origin}${__DEV__ ? '' : '/lifequest'}/`;
  // iPhone and Android: registered under the mobile platform when the native apps ship.
  return makeRedirectUri({ scheme: 'lifequest', path: 'auth' });
}

/**
 * Sign-in with an email code (A6 §3): authorization code flow with PKCE, no client secret. On the
 * web it opens a popup, which must happen straight from a tap, so the request is prepared ahead
 * and `ready` turns true once it is.
 *
 * `chooseAccount` always shows the sign-in page, even when the sign-in service still remembers
 * someone in this browser, so a first sign-in never quietly connects the wrong account. "Sign in
 * again" leaves it off and reuses the remembered session when there is one.
 */
export function useSignIn({ chooseAccount = false }: { chooseAccount?: boolean } = {}) {
  const uri = redirectUri();
  const [request, , promptAsync] = useAuthRequest(
    {
      clientId: CLOUD.clientId,
      scopes: [...CLOUD.scopes],
      redirectUri: uri,
      usePKCE: true,
      responseType: ResponseType.Code,
      ...(chooseAccount ? { prompt: Prompt.Login } : {}),
    },
    DISCOVERY,
  );

  /** Runs the sign-in. Returns the tokens, or `null` if the person closed the sign-in window. */
  async function signIn(): Promise<Tokens | null> {
    if (!request) return null;
    const result = await promptAsync({ windowFeatures: { width: 480, height: 720 } });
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
