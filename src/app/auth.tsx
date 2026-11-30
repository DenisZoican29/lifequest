import { useRouter } from 'expo-router';
import { useEffect } from 'react';

/**
 * iPhone and Android: the sign-in result comes back on `lifequest://auth` (A6 §3). expo-auth-session
 * reads it; if Expo Router also opens it as a page, this invisible screen just returns to where
 * the sign-in started instead of showing "Unmatched route".
 */
export default function AuthReturn() {
  const router = useRouter();
  useEffect(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [router]);
  return null;
}
