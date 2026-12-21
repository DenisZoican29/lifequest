import { format, formatDistanceToNow } from 'date-fns';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, type ReactNode } from 'react';
import { AppState, Pressable, StyleSheet, View } from 'react-native';

import type { ActivityEvent, Person } from '@/social/api';
import { actionText } from '@/social/feed';
import { refreshFriends, useFriends } from '@/state/friends';

import { Button, Card, IconTile, Ionicons, T, type IconName } from './components';
import { radius, space, TOUCH, usePalette, type Palette } from './theme';

/** Shared pieces of the Friends screens (docs/spec-friends-activity.md). */

const AVATAR_TONES: (keyof Palette)[] = ['sky', 'peach', 'lavender', 'mint', 'gold', 'cream'];

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
}

export function Avatar({ person, size = 44 }: { person: Person; size?: number }) {
  const p = usePalette();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.avatar, { width: size, height: size, backgroundColor: p[AVATAR_TONES[person.color % AVATAR_TONES.length]] as string }]}>
      <T kind="bodyStrong" color={p.ink} style={{ fontSize: size * 0.36 }}>{initials(person.displayName)}</T>
    </View>
  );
}

const timeOf = (iso: string) => format(new Date(iso), 'p');

export function FriendsEmpty({ icon, title, body, action }: { icon: IconName; title: string; body: string; action?: ReactNode }) {
  const p = usePalette();
  return (
    <Card style={styles.empty}>
      <IconTile icon={icon} bg={p.mint} color={p.forest} />
      <View style={styles.emptyCopy}>
        <T kind="h3" accessibilityRole="header">{title}</T>
        <T kind="small">{body}</T>
      </View>
      {action}
    </Card>
  );
}

/** One shared moment: who, what, any detail they chose to share, when, and a Cheer button. */
export function ActivityRow({ event, onPerson, onCheer, highlighted, grouped, divided }: {
  event: ActivityEvent;
  onPerson: () => void;
  onCheer: () => void;
  highlighted?: boolean;
  grouped?: boolean;
  divided?: boolean;
}) {
  const p = usePalette();
  const what = actionText(event);
  return (
    <View style={[
      styles.activity,
      { backgroundColor: highlighted ? p.mint : p.surface },
      grouped ? divided && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.border }
        : [styles.activityCard, { borderColor: p.border }],
    ]}>
      <Pressable onPress={onPerson} accessibilityRole="button"
        accessibilityLabel={`${event.person.displayName} ${what}. ${event.title ? `${event.title}. ` : ''}${timeOf(event.occurredAt)}. View friend`}
        style={({ pressed }) => [styles.activityPerson, pressed && styles.pressed]}>
        <Avatar person={event.person} size={38} />
        <View style={styles.grow}>
          <T kind="bodyStrong">{event.person.displayName}</T>
          <T kind="small">{what.charAt(0).toUpperCase() + what.slice(1)}{event.title ? ` · ${event.title}` : ''}</T>
          <T kind="meta">{timeOf(event.occurredAt)}</T>
        </View>
      </Pressable>
      <Pressable
        onPress={onCheer}
        accessibilityRole="button"
        accessibilityState={{ selected: event.cheered }}
        aria-pressed={event.cheered}
        accessibilityLabel={`${event.cheered ? 'Remove your cheer for' : 'Cheer'} ${event.person.displayName}. ${event.cheers} ${event.cheers === 1 ? 'cheer' : 'cheers'}`}
        style={({ pressed }) => [
          styles.cheer,
          { backgroundColor: event.cheered ? p.mint : 'transparent' },
          pressed && styles.pressed,
        ]}>
        <Ionicons name={event.cheered ? 'heart' : 'heart-outline'} size={18} color={event.cheered ? p.forest : p.muted} aria-hidden />
        {event.cheers > 0 && <T kind="meta" color={event.cheered ? p.onMint : p.muted}>{event.cheers}</T>}
      </Pressable>
    </View>
  );
}

/** A person with a right-hand area for actions (requests, search results, friends list). */
export function PersonRow({ person, subtitle, onPress, children }: { person: Person; subtitle?: string; onPress?: () => void; children?: ReactNode }) {
  const p = usePalette();
  const body = (
    <>
      <Avatar person={person} />
      <View style={styles.grow}>
        <T kind="bodyStrong">{person.displayName}</T>
        <T kind="small">@{person.name}{subtitle ? ` · ${subtitle}` : ''}</T>
      </View>
      {children}
      {onPress && !children && <Ionicons name="chevron-forward" size={18} color={p.muted} aria-hidden />}
    </>
  );
  return onPress ? (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${person.displayName}, @${person.name}`}
      style={({ pressed }) => [styles.person, { opacity: pressed ? 0.75 : 1 }]}>
      {body}
    </Pressable>
  ) : (
    <View style={styles.person}>{body}</View>
  );
}

/** Offline or a failed refresh: what is shown and since when, with Try again (spec: Loading and recovery). */
export function RefreshNotice() {
  const p = usePalette();
  const { refreshError, refreshedAt, refreshing } = useFriends();
  if (!refreshError || !refreshedAt) return null;
  const when = formatDistanceToNow(new Date(refreshedAt), { addSuffix: true });
  return (
    <Card tone={refreshError.offline ? 'cream' : 'rose'} style={styles.notice}>
      <Ionicons name={refreshError.offline ? 'cloud-offline-outline' : 'alert-circle-outline'} size={22} color={p.ink} aria-hidden />
      <View style={styles.grow}>
        <T kind="bodyStrong">{refreshError.offline ? "You're offline" : "Couldn't refresh"}</T>
        <T kind="small">Showing activity from {when}.</T>
      </View>
      <Button title={refreshing ? 'Trying…' : 'Try again'} kind="secondary" compact disabled={refreshing} onPress={() => void refreshFriends()} />
    </Card>
  );
}

/** Refreshes when a Friends screen comes into view and when the app returns to the foreground. */
export function useFriendsRefresh() {
  useFocusEffect(useCallback(() => void refreshFriends(), []));
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void refreshFriends());
    return () => sub.remove();
  }, []);
}

const styles = StyleSheet.create({
  avatar: { borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  empty: { alignItems: 'flex-start', padding: space.xl, gap: space.md },
  emptyCopy: { gap: space.xs },
  activity: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.md, paddingVertical: space.md },
  activityCard: { borderWidth: 1, borderRadius: radius.md },
  activityPerson: { flex: 1, minHeight: TOUCH, flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  grow: { flex: 1, minWidth: 0, gap: 2 },
  pressed: { opacity: 0.72 },
  cheer: {
    minHeight: TOUCH,
    minWidth: TOUCH,
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 4,
  },
  person: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: TOUCH, paddingVertical: space.xs },
  notice: { flexDirection: 'row', alignItems: 'center', gap: space.md },
});
