import { format } from 'date-fns';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Switch, View } from 'react-native';

import { FriendsError } from '@/social/api';
import { actionText } from '@/social/feed';
import { friendsAction, friendsApi, useFriends } from '@/state/friends';
import { Button, Card, ConfirmDialog, EmptyState, Screen, T } from '@/ui/components';
import { Avatar } from '@/ui/friends';
import { space, usePalette } from '@/ui/theme';
import { toast } from '@/ui/toast';

/** Friend detail (spec: Screen map): name, latest shared activity, Mute activity and Remove friend. */
export default function FriendDetail() {
  const p = usePalette();
  const { name } = useLocalSearchParams<{ name: string }>();
  const { people, events } = useFriends();
  const friend = people.friends.find((f) => f.name === name);
  const latest = events.filter((e) => e.person.name === name).sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0];
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string>();

  if (!friend) {
    return (
      <Screen edges={['bottom']}>
        <Stack.Screen options={{ title: 'Friend' }} />
        <EmptyState title="Not a friend right now" body="This person isn't in your friends list." action={<Button title="All friends" onPress={() => router.replace('/friends/people')} />} />
      </Screen>
    );
  }

  const run = async (action: () => Promise<unknown>, done?: () => void) => {
    setBusy(true);
    setError(undefined);
    try {
      await friendsAction(action);
      done?.();
    } catch (e) {
      setError(e instanceof FriendsError ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ title: friend.displayName }} />
      <Card style={styles.head}>
        <Avatar person={friend} size={64} />
        <View style={styles.grow}>
          <T kind="h2">{friend.displayName}</T>
          <T kind="small">@{friend.name}{friend.since ? ` · Friends since ${format(new Date(friend.since), 'd MMM yyyy')}` : ''}</T>
        </View>
      </Card>

      <Card style={{ gap: space.xs }}>
        <T kind="eyebrow">LATEST SHARED</T>
        {latest ? (
          <>
            <T kind="bodyStrong">{friend.displayName} {actionText(latest)}</T>
            {latest.title ? <T kind="small">{latest.title}</T> : null}
            <T kind="meta">{format(new Date(latest.occurredAt), 'EEEE d MMM, p')}</T>
          </>
        ) : (
          <T kind="small">{friend.muted ? 'Activity is muted.' : 'Nothing shared this week.'}</T>
        )}
      </Card>

      <Card style={styles.row}>
        <View style={styles.grow}>
          <T kind="bodyStrong">Mute activity</T>
          <T kind="small">Hide {friend.displayName}’s activity and Sprig’s notes about them. You stay friends.</T>
        </View>
        <Switch
          accessibilityLabel={`Mute ${friend.displayName}'s activity`}
          value={friend.muted}
          disabled={busy}
          trackColor={{ true: p.forest, false: p.track }}
          onValueChange={(on) => void run(() => (on ? friendsApi.mute(friend.name) : friendsApi.unmute(friend.name)))}
        />
      </Card>
      {error && <T kind="small" color={p.roseInk}>{error}</T>}

      <Button title="Remove friend" kind="danger" icon="person-remove-outline" disabled={busy} onPress={() => setConfirm(true)} />
      <ConfirmDialog
        visible={confirm}
        title={`Remove ${friend.displayName}?`}
        body="You'll stop seeing each other's activity. To connect again, one of you sends a new request."
        confirmLabel="Remove"
        kind="danger"
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false);
          void run(() => friendsApi.remove(friend.name), () => {
            toast(`Removed ${friend.displayName}`);
            router.replace('/friends/people');
          });
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  grow: { flex: 1, gap: 2 },
});
