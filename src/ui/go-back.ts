import { router } from 'expo-router';

/** Closes the current screen. After a reload or a direct link there is no previous screen, so it opens Today. */
export function goBack(): void {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}
