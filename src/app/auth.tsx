import { router } from 'expo-router';
import { useEffect } from 'react';

import { useStore } from '@/state/store';

/**
 * iPhone and Android: the sign-in result comes back on `lifequest://auth` (A6 §3). expo-auth-session
 * reads it; if Expo Router also opens it as a page, this invisible screen just returns to where
 * the sign-in started instead of showing "Unmatched route".
 *
 * It is also the first screen that isn't behind a guard, so a fresh device that opens "/" before
 * onboarding lands here. Going to "/" again would loop forever (blank page); onboarding comes first.
 */
export default function AuthReturn() {
  const ready = useStore((s) => s.ready);
  const onboarded = useStore((s) => s.snapshot.settings.onboarded);
  useEffect(() => {
    if (!ready) return;
    if (router.canGoBack()) router.back();
    else router.replace(onboarded ? '/' : '/onboarding');
  }, [ready, onboarded]);
  return null;
}
