import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { FriendsError, type Person } from '@/social/api';
import { friendsAction, friendsApi, useFriends } from '@/state/friends';
import { Button, Card, Ionicons, Row, Screen, StatusChip, T, UnderlineTabs, type IconName } from '@/ui/components';
import { FriendsEmpty, PersonRow, RefreshNotice, useFriendsRefresh } from '@/ui/friends';
import { radius, space, usePalette } from '@/ui/theme';

type Tab = 'friends' | 'requests';

/**
 * People (spec: Friends page layout): All friends and Requests. Requests lists Received first,
 * then Sent. Accepting the last incoming request shows a confirmation with View friend.
 */
export default function People() {
  const p = usePalette();
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(params.tab === 'requests' ? 'requests' : 'friends');
  const { people } = useFriends();
  const [busy, setBusy] = useState<string>();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [accepted, setAccepted] = useState<Person>();
  useFriendsRefresh();

  const act = async (who: Person, run: () => Promise<unknown>, after?: () => void) => {
    setBusy(who.name);
    setErrors((e) => ({ ...e, [who.name]: '' }));
    try {
      await friendsAction(run);
      after?.();
    } catch (e) {
      // Feedback stays beside the action; a request that changed shows its latest state after refresh.
      setErrors((x) => ({ ...x, [who.name]: e instanceof FriendsError ? e.message : 'Something went wrong. Try again.' }));
    } finally {
      setBusy(undefined);
    }
  };

  const received = people.received.length;
  const sent = people.sent.length;

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ title: 'People' }} />
      <UnderlineTabs
        label="People"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'friends', label: 'All friends' },
          { value: 'requests', label: received > 0 ? `Requests (${received})` : 'Requests' },
        ]}
      />
      <RefreshNotice />

      {tab === 'requests' && accepted && (
        <Card tone="mint" style={styles.confirm}>
          <View style={styles.grow}>
            <T kind="bodyStrong">You and {accepted.displayName} are now friends</T>
            <T kind="small">You’ll see what they choose to share.</T>
          </View>
          <Button title="View friend" kind="secondary" compact onPress={() => router.push({ pathname: '/friend/[name]', params: { name: accepted.name } })} />
        </Card>
      )}

      {tab === 'friends' ? (
        people.friends.length === 0 ? (
          <FriendsEmpty
            icon="people-outline"
            title="No friends yet"
            body="Add someone by their account name. Once they accept, you'll find them here."
            action={<Button title="Add friend" icon="person-add-outline" onPress={() => router.push('/friends/add')} />}
          />
        ) : (
          <Card style={styles.list}>
            {people.friends.map((f, index) => (
              <View key={f.name} style={[styles.person, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.border }]}>
                <PersonRow person={f} subtitle={f.muted ? 'Muted' : undefined}
                  onPress={() => router.push({ pathname: '/friend/[name]', params: { name: f.name } })} />
              </View>
            ))}
          </Card>
        )
      ) : received === 0 && sent === 0 ? (
        !accepted && (
          <FriendsEmpty
            icon="mail-outline"
            title="No pending requests"
            body="Friend requests you send or receive will appear here."
            action={<Button title="Add friend" icon="person-add-outline" compact onPress={() => router.push('/friends/add')} />}
          />
        )
      ) : (
        <>
          {received > 0 && (
            <RequestGroup title="Received" count={received} icon="mail-unread-outline">
              {people.received.map((r) => (
                <View key={r.name} style={[styles.item, { borderTopColor: p.border }]}>
                  <PersonRow person={r} />
                  <Row style={styles.requestActions}>
                    <Button title={busy === r.name ? 'Accepting…' : 'Accept'} icon="checkmark" compact disabled={!!busy}
                      onPress={() => void act(r, () => friendsApi.accept(r.name), () => {
                        // The last incoming request: show the confirmation; otherwise stay in Requests.
                        if (useFriends.getState().people.received.length === 0) setAccepted(r);
                      })} />
                    <Button title="Decline" kind="tertiary" compact disabled={!!busy} onPress={() => void act(r, () => friendsApi.decline(r.name))} />
                  </Row>
                  {errors[r.name] ? <T kind="small" color={p.roseInk}>{errors[r.name]}</T> : null}
                </View>
              ))}
            </RequestGroup>
          )}

          {sent > 0 && (
            <RequestGroup title="Sent" count={sent} icon="paper-plane-outline">
              {people.sent.map((r) => (
                <View key={r.name} style={[styles.item, { borderTopColor: p.border }]}>
                  <PersonRow person={r}>
                    <StatusChip label="Pending" tone="neutral" />
                  </PersonRow>
                  <Button title={busy === r.name ? 'Canceling…' : 'Cancel request'} kind="ghost" compact disabled={!!busy}
                    onPress={() => void act(r, () => friendsApi.cancel(r.name))} style={{ alignSelf: 'flex-start' }} />
                  {errors[r.name] ? <T kind="small" color={p.roseInk}>{errors[r.name]}</T> : null}
                </View>
              ))}
            </RequestGroup>
          )}
        </>
      )}
    </Screen>
  );
}

function RequestGroup({ title, count, icon, children }: { title: string; count: number; icon: IconName; children: ReactNode }) {
  const p = usePalette();
  return (
    <Card style={styles.list}>
      <Row style={[styles.groupHeading, { backgroundColor: p.input.fill }]}>
        <Ionicons name={icon} size={17} color={p.forest} aria-hidden />
        <T kind="bodyStrong" accessibilityRole="header" style={styles.grow}>{title}</T>
        <StatusChip label={String(count)} tone="neutral" />
      </Row>
      {children}
    </Card>
  );
}

const styles = StyleSheet.create({
  list: { padding: 0, gap: 0, borderRadius: radius.md, overflow: 'hidden' },
  person: { paddingHorizontal: space.md, paddingVertical: space.xs },
  groupHeading: { paddingHorizontal: space.md, paddingVertical: space.sm },
  item: { gap: space.sm, padding: space.md, borderTopWidth: StyleSheet.hairlineWidth },
  requestActions: { flexWrap: 'wrap' },
  confirm: { alignItems: 'flex-start', gap: space.md },
  grow: { flex: 1, gap: 2 },
});
