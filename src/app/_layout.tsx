import { Bitter_700Bold } from '@expo-google-fonts/bitter';
import { Lato_400Regular, Lato_700Bold, Lato_900Black } from '@expo-google-fonts/lato';
import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, router, Stack, ThemeProvider, useRouter, type Href } from 'expo-router';
import { useEffect, type ReactNode } from 'react';
import { ActivityIndicator, Platform, Pressable, View } from 'react-native';

import { startFriends } from '@/state/friends';
import { finishRedirectSignIn, useSignInOutcome } from '@/state/sign-in';
import { useStore } from '@/state/store';
import { startSync } from '@/state/sync';
import { Button, Ionicons, T } from '@/ui/components';
import { SignInOutcomeHost } from '@/ui/sync-card';
import { font, SHELL_WIDTH, TOUCH, useIsDark, usePalette } from '@/ui/theme';
import { ToastHost } from '@/ui/toast';

/**
 * Web: after coming back from the sign-in page (which returns to the site root), reopens the page
 * the sign-in started from, so Settings shows how it went. During onboarding there is nothing to
 * do: the onboarding screen is already showing, or the synced data moved this device past it.
 */
function SignInReturn({ onboarded }: { onboarded: boolean }) {
  const router = useRouter();
  const returnTo = useSignInOutcome((o) => o.returnTo);
  useEffect(() => {
    if (!returnTo) return;
    // Cleared inside the timer: clearing it first would re-run this effect and cancel the timer.
    const id = setTimeout(() => {
      useSignInOutcome.setState({ returnTo: undefined });
      if (!onboarded) return;
      // The router still holds the address the sign-in service sent back, code included.
      router.replace('/');
      if (returnTo !== '/' && !returnTo.startsWith('/onboarding')) router.push(returnTo as Href);
    }, 0);
    return () => clearTimeout(id);
  }, [returnTo, onboarded, router]);
  return null;
}

/** Desktop browser POC: centre a phone-width app shell (design spec §12). */
function Shell({ children }: { children: ReactNode }) {
  const p = usePalette();
  if (Platform.OS !== 'web') return <>{children}</>;
  return (
    <View style={{ flex: 1, backgroundColor: p.shell, alignItems: 'center' }}>
      <View style={{ flex: 1, width: '100%', maxWidth: SHELL_WIDTH, backgroundColor: p.canvas, borderLeftWidth: 1, borderRightWidth: 1, borderColor: p.border, overflow: 'hidden' }}>
        {children}
      </View>
    </View>
  );
}

/** Looks like the normal header back arrow, for screens opened from a link. */
function BackToToday({ color }: { color: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back to Today"
      onPress={() => router.replace('/')}
      style={{ width: TOUCH, height: TOUCH, marginLeft: 6, marginRight: 6, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name="arrow-back" size={24} color={color} />
    </Pressable>
  );
}

export default function RootLayout() {
  const p = usePalette();
  const dark = useIsDark();
  const ready = useStore((s) => s.ready);
  const loadError = useStore((s) => s.loadError);
  const onboarded = useStore((s) => s.snapshot.settings.onboarded);
  const [fontsLoaded, fontError] = useFonts({ Lato_400Regular, Lato_700Bold, Lato_900Black, Bitter_700Bold });
  // A font failure falls back to system fonts rather than blocking the app.
  const fontsReady = fontsLoaded || !!fontError;

  useEffect(() => {
    // Sync starts after the local data has loaded, so a merge never runs on an empty snapshot.
    void useStore.getState().init().then(() => {
      if (useStore.getState().loadError) return;
      startSync();
      startFriends();
      // Web: this load may be the sign-in service sending the person back (A6 §3).
      if (Platform.OS === 'web') void finishRedirectSignIn();
    });
    // Re-evaluate "today" so the free allowance resets when local midnight passes.
    const id = setInterval(() => useStore.getState().bumpTick(), 30_000);
    return () => clearInterval(id);
  }, []);

  const base = dark ? DarkTheme : DefaultTheme;
  const navTheme = {
    ...base,
    colors: { ...base.colors, background: p.canvas, card: p.canvas, text: p.ink, border: p.border, primary: p.forest },
  };

  if (!ready || !fontsReady || loadError) {
    return (
      <Shell>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: p.canvas, padding: 24, gap: 12 }}>
          {loadError ? (
            <>
              <T kind="h2">Could not open local storage</T>
              <T kind="muted" style={{ textAlign: 'center' }}>
                {loadError}. Private windows or blocked site data can prevent saving.
              </T>
              <Button
                title="Try again"
                onPress={() => void useStore.getState().init().then(() => !useStore.getState().loadError && startSync())}
              />
            </>
          ) : (
            <ActivityIndicator color={p.forest} />
          )}
        </View>
      </Shell>
    );
  }

  return (
    <ThemeProvider value={navTheme}>
      <Shell>
        <Stack
          screenOptions={({ navigation }) => ({
            // Opened from a link or reloaded: there is nothing to go back to, so offer the way to Today.
            headerLeft: navigation.canGoBack() ? undefined : () => <BackToToday color={p.ink} />,
            headerStyle: { backgroundColor: p.canvas },
            headerTintColor: p.ink,
            headerTitleStyle: { fontFamily: font.display, fontSize: 18 },
            headerShadowVisible: false,
            contentStyle: { backgroundColor: p.canvas },
          })}>
          {/* First run shows onboarding only; afterwards it is unreachable until data is erased. */}
          <Stack.Protected guard={onboarded}>
            <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'LifeQuest' }} />
            <Stack.Screen name="settings" options={{ title: 'Settings' }} />
            <Stack.Screen name="goal/[id]" options={{ title: 'Goal' }} />
            <Stack.Screen name="goal-form" options={{ title: 'Goal' }} />
            <Stack.Screen name="task-form" options={{ title: 'Quest' }} />
            <Stack.Screen name="friends/index" options={{ title: 'Friends' }} />
            <Stack.Screen name="friends/people" options={{ title: 'People' }} />
            <Stack.Screen name="friends/add" options={{ title: 'Add friend' }} />
            <Stack.Screen name="friends/name" options={{ title: 'Your account name' }} />
            <Stack.Screen name="friends/sharing" options={{ title: 'Sharing' }} />
            <Stack.Screen name="friend/[name]" options={{ title: 'Friend' }} />
          </Stack.Protected>
          <Stack.Protected guard={!onboarded}>
            <Stack.Screen name="onboarding" options={{ headerShown: false, title: 'Welcome' }} />
          </Stack.Protected>
          {/* iPhone/Android sign-in return (lifequest://auth): reachable during onboarding too. */}
          <Stack.Screen name="auth" options={{ headerShown: false, animation: 'none' }} />
        </Stack>
        <SignInReturn onboarded={onboarded} />
        <SignInOutcomeHost />
        <ToastHost />
      </Shell>
    </ThemeProvider>
  );
}
