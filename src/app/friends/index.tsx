import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { toLocalDate } from '@/domain/dates';
import { feedDays } from '@/social/feed';
import { FriendsError } from '@/social/api';
import { refreshFriends, toggleCheer, useFriends } from '@/state/friends';
import { useSync } from '@/state/sync';
import { Button, Card, IconTile, Ionicons, Screen, ScreenHeader, T, UnderlineTabs } from '@/ui/components';
import { ActivityRow, Avatar, FriendsEmpty, RefreshNotice, useFriendsRefresh } from '@/ui/friends';
import { SyncCard } from '@/ui/sync-card';
import { radius, space, TOUCH, usePalette } from '@/ui/theme';
import { toast } from '@/ui/toast';

type Range = 'today' | 'week';

/**
 * Friends (docs/spec-friends-activity.md): People and Add friend above Activity, with Today and
 * This week filters. Opening with `?event=<id>` (from Sprig's bubble) shows that exact event.
 */
export default function Friends() {
  const p = usePalette();
  const { event: focus } = useLocalSearchParams<{ event?: string }>();
  const signedIn = useSync((s) => s.status !== 'off');
  const { phase, me, people, events, refreshError, refreshing } = useFriends();
  const [chosen, setRange] = useState<Range>();
  const today = toLocalDate(new Date());
  useFriendsRefresh();

  const focused = focus ? events.find((e) => e.id === focus) : undefined;
  // Opening an event from an earlier day shows This week; otherwise Today until the person picks.
  const range: Range = chosen ?? (focused && toLocalDate(new Date(focused.occurredAt)) !== today ? 'week' : 'today');
  // Sprig's bubble names one event: if it's gone (removed, or no longer today), say so once.
  useEffect(() => {
    if (!focus || phase !== 'ready' || refreshError) return;
    if (!focused) toast('That activity is no longer available.');
  }, [focus, focused, phase, refreshError]);

  const days = feedDays(events, today, range);
  const weekHasMore = range === 'today' && feedDays(events, today, 'week').some((day) => day.date !== today);
  const received = people.received.length;
  const hasFriends = people.friends.length > 0;
  const addFriend = () => router.push(me ? '/friends/add' : '/friends/name');

  const cheer = async (id: string) => {
    const event = events.find((e) => e.id === id);
    if (!event) return;
    try {
      await toggleCheer(event);
    } catch (e) {
      toast(e instanceof FriendsError ? e.message : "Couldn't update your cheer. Try again.", 'error');
    }
  };

  if (!signedIn || phase === 'signed-out') {
    return (
      <Screen edges={['bottom']}>
        <Stack.Screen options={{ title: 'Friends', headerTitle: '' }} />
        <ScreenHeader title="Friends" />
        <SyncCard forFriends />
      </Screen>
    );
  }

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ title: 'Friends', headerTitle: '' }} />
      <ScreenHeader title="Friends" right={hasFriends
        ? <Button title="Add friend" icon="person-add-outline" compact onPress={addFriend} />
        : undefined} />

      {phase === 'loading' ? (
        <View accessibilityLabel="Loading friends" accessibilityRole="progressbar" style={{ gap: space.sm }}>
          {[0, 1, 2].map((i) => (
            <View key={i} style={[styles.placeholder, { backgroundColor: p.track }]} />
          ))}
        </View>
      ) : phase === 'error' ? (
        <FriendsEmpty
          icon={refreshError?.offline ? 'cloud-offline-outline' : 'alert-circle-outline'}
          title={refreshError?.offline ? "You're offline" : "Couldn't load Friends"}
          body={refreshError?.message ?? 'Try again to load your friends and their activity.'}
          action={<Button title={refreshing ? 'Trying again…' : 'Try again'} icon="refresh" disabled={refreshing} onPress={() => void refreshFriends()} />}
        />
      ) : (
        <>
          {me && (
            <Card style={styles.directory}>
              <Pressable accessibilityRole="button" onPress={() => router.push('/friends/people')}
                style={({ pressed }) => [styles.directoryRow, pressed && styles.pressed]}>
                <IconTile icon="people-outline" bg={p.input.fill} color={p.forest} size={36} />
                <View style={styles.directoryCopy}>
                  <T kind="bodyStrong">People</T>
                  <T kind="meta">{people.friends.length} {people.friends.length === 1 ? 'friend' : 'friends'}</T>
                </View>
                <View style={styles.avatars}>
                  {people.friends.slice(0, 2).map((person) => <Avatar key={person.name} person={person} size={26} />)}
                </View>
                <Ionicons name="chevron-forward" size={16} color={p.muted} aria-hidden />
              </Pressable>
              {received > 0 && (
                <Pressable accessibilityRole="button" accessibilityLabel={`${received} incoming friend ${received === 1 ? 'request' : 'requests'}`}
                  onPress={() => router.push({ pathname: '/friends/people', params: { tab: 'requests' } })}
                  style={({ pressed }) => [styles.directoryRow, { backgroundColor: p.mint }, pressed && styles.pressed]}>
                  <IconTile icon="mail-unread-outline" bg={p.mint} color={p.forest} size={36} />
                  <T kind="bodyStrong" style={styles.directoryCopy} color={p.forest}>Requests</T>
                  <T kind="bodyStrong" color={p.forest}>{received}</T>
                  <Ionicons name="chevron-forward" size={16} color={p.forest} aria-hidden />
                </Pressable>
              )}
            </Card>
          )}
          <RefreshNotice />

          {hasFriends && (
            <View style={styles.heading}>
              <T kind="h2" accessibilityRole="header">Activity</T>
              <UnderlineTabs
                label="Activity period"
                value={range}
                onChange={setRange}
                options={[{ value: 'today', label: 'Today' }, { value: 'week', label: 'This week' }]}
              />
            </View>
          )}

          {!hasFriends ? (
            <FriendsEmpty
              icon="person-add-outline"
              title="Find your friends"
              body="Search by account name to connect and see the moments friends choose to share."
              action={<Button title="Add friend" icon="person-add-outline" onPress={addFriend} />}
            />
          ) : days.length === 0 ? (
            <FriendsEmpty
              icon="time-outline"
              title={range === 'today' ? 'Nothing shared today yet' : 'Nothing shared this week yet'}
              body="Your friends' shared quests show up here as they happen."
              action={weekHasMore ? <Button title="See this week" kind="secondary" onPress={() => setRange('week')} /> : undefined}
            />
          ) : (
            <View style={styles.feed}>
              {days.map((day) => (
                <View key={day.date} style={styles.feedDay}>
                  {range === 'week' && <T kind="small" accessibilityRole="header">{day.label}</T>}
                  <Card style={styles.directory}>
                    {day.events.map((e, index) => (
                      <ActivityRow
                        key={e.id}
                        event={e}
                        grouped
                        divided={index > 0}
                        highlighted={e.id === focus}
                        onPerson={() => router.push({ pathname: '/friend/[name]', params: { name: e.person.name } })}
                        onCheer={() => void cheer(e.id)}
                      />
                    ))}
                  </Card>
                </View>
              ))}
            </View>
          )}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  directory: { borderRadius: radius.md, padding: 0, gap: 0, overflow: 'hidden' },
  directoryRow: {
    flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: TOUCH,
    paddingHorizontal: space.md, paddingVertical: space.sm,
  },
  directoryCopy: { flex: 1, minWidth: 0 },
  avatars: { flexDirection: 'row', gap: space.xs },
  pressed: { opacity: 0.72 },
  heading: { gap: space.sm, marginTop: space.sm },
  feed: { gap: space.lg },
  feedDay: { gap: space.sm },
  placeholder: { height: 76, borderRadius: radius.md, opacity: 0.6 },
});
