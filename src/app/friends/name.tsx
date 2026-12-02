import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { FriendsError } from '@/social/api';
import { friendsApi, refreshFriends, useFriends } from '@/state/friends';
import { useSync } from '@/state/sync';
import { Button, Card, Field, FormFooter, Screen, T } from '@/ui/components';
import { space, usePalette } from '@/ui/theme';

const VALID = /^[a-z0-9_]{3,24}$/;
const normalize = (s: string) => s.trim().replace(/^@/, '').toLowerCase();

/**
 * Choose account name (spec: Unique account names): one unique public @name, shown the first
 * time someone adds a friend. Availability is a hint; saving reserves it for good.
 */
export default function ChooseName() {
  const p = usePalette();
  const { next } = useLocalSearchParams<{ next?: 'add' | 'people' | 'sharing' }>();
  const account = useSync((s) => s.account);
  const me = useFriends((s) => s.me);
  // Suggested only from the display name: a public name made from the email would reveal part of it.
  const suggested = account?.name ?? '';
  const [name, setName] = useState(normalize(suggested).replace(/[^a-z0-9_]/g, '').slice(0, 24));
  const [displayName, setDisplayName] = useState(account?.name ?? '');
  const [check, setCheck] = useState<{ name: string; available: boolean }>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const clean = normalize(name);
  const valid = VALID.test(clean);
  const taken = check?.name === clean && !check.available;
  const target = next === 'people' ? '/friends/people' : next === 'sharing' ? '/friends/sharing' : '/friends/add';

  // Someone who already has a name never needs this screen.
  useEffect(() => {
    if (me) router.replace(target);
  }, [me, target]);

  // Availability hint, checked shortly after typing stops.
  useEffect(() => {
    if (!valid) return;
    let live = true;
    const id = setTimeout(() => {
      friendsApi.nameAvailable(clean).then((r) => live && setCheck({ name: clean, available: r.available })).catch(() => undefined);
    }, 400);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [clean, valid]);

  const hint = !clean
    ? 'Your public name. Friends find you by it.'
    : !valid
      ? 'Use 3–24 letters, numbers or underscores.'
      : check?.name !== clean
        ? 'Checking…'
        : check.available ? `@${clean} is available.` : `@${clean} is taken. Try another one.`;

  const save = async () => {
    setSaving(true);
    setError(undefined);
    try {
      await friendsApi.saveMe({ name: clean, displayName: displayName.trim() || clean });
      await refreshFriends();
      router.replace(target);
    } catch (e) {
      // Keep what was typed; a name taken in the meantime asks for another one.
      setError(e instanceof FriendsError ? e.message : "Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen
      edges={['bottom']}
      footer={(
        <FormFooter>
          <Button title={saving ? 'Saving…' : 'Save and continue'} icon="checkmark" onPress={save} disabled={saving || !valid || taken} />
        </FormFooter>
      )}>
      <Stack.Screen options={{ title: 'Your account name' }} />
      <Card style={{ gap: space.md }}>
        <T kind="h3" accessibilityRole="header">Choose your account name</T>
        <T kind="small">Friends add you by this name, like @{clean || 'alex'}. It can’t be changed later.</T>
        <View style={styles.at}>
          <Field label="Account name" value={name} onChangeText={(v) => setName(v.replace(/\s/g, ''))} placeholder="alex" plain hint={hint}
            error={error ?? (taken ? `@${clean} is taken.` : undefined)} />
        </View>
        <Field label="Display name" value={displayName} onChangeText={setDisplayName} placeholder="Alex" hint="Shown to friends next to your @name." />
        <T kind="meta" color={p.muted}>Your email, coins and screen time are never shown to friends.</T>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  at: { gap: space.xs },
});
