import { setStringAsync } from 'expo-clipboard';
import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { FriendsError, type SearchResult } from '@/social/api';
import { friendsAction, friendsApi, useFriends } from '@/state/friends';
import { Button, Card, IconTile, Screen, SearchField, StatusChip, T } from '@/ui/components';
import { PersonRow } from '@/ui/friends';
import { radius, space, usePalette } from '@/ui/theme';
import { toast } from '@/ui/toast';

/**
 * Add friend (spec: Unique account names and search): your own @name with Copy, and an exact
 * search by account name. Sending keeps you here and turns the row into Requested.
 */
export default function AddFriend() {
  const p = usePalette();
  const me = useFriends((s) => s.me);
  const [query, setQuery] = useState('');
  const [searched, setSearched] = useState<string>();
  const [result, setResult] = useState<SearchResult | null>();
  const [busy, setBusy] = useState<'search' | 'send'>();
  const [error, setError] = useState<string>();
  const accountName = query.trim().replace(/^@/, '').toLowerCase();
  const visibleResult = searched === accountName && busy !== 'search' ? result : undefined;

  const search = async () => {
    if (!accountName || busy) return;
    setBusy('search');
    setError(undefined);
    setResult(undefined);
    try {
      const { result: found } = await friendsApi.search(accountName);
      setResult(found);
      setSearched(accountName);
    } catch (e) {
      setError(e instanceof FriendsError ? e.message : "Couldn't search. Try again.");
    } finally {
      setBusy(undefined);
    }
  };

  const send = async () => {
    if (!visibleResult || busy) return;
    setBusy('send');
    setError(undefined);
    try {
      const { relationship } = await friendsAction(() => friendsApi.sendRequest(visibleResult.name));
      setResult({ ...visibleResult, relationship });
    } catch (e) {
      setError(e instanceof FriendsError ? e.message : "Couldn't send the request. Try again.");
    } finally {
      setBusy(undefined);
    }
  };

  const copy = async () => {
    if (!me) return;
    await setStringAsync(`@${me.name}`);
    toast(`Copied @${me.name}`);
  };

  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ title: 'Add friend' }} />
      <Card style={styles.search}>
        <SearchField label="Search by account name" value={query} onChangeText={(value) => {
          setQuery(value);
          setError(undefined);
        }} onSubmit={() => void search()} autoFocus />
        <Button title={busy === 'search' ? 'Searching…' : 'Search'} icon="search" compact disabled={!!busy || !accountName} onPress={() => void search()} style={styles.action} />
        {error && <T kind="small" color={p.roseInk}>{error}</T>}
        {visibleResult === null && <T kind="small">No matching account. Check the spelling and try again.</T>}
      </Card>
      {visibleResult && (
        <Card style={styles.result}>
          <PersonRow person={visibleResult} />
          <View style={styles.action}>
            <ResultAction result={visibleResult} busy={busy === 'send'} onSend={() => void send()} />
          </View>
        </Card>
      )}
      {me && (
        <Card style={styles.mine}>
          <IconTile icon="at-outline" bg={p.input.fill} color={p.forest} size={36} />
          <View style={styles.grow}>
            <T kind="bodyStrong">@{me.name}</T>
            <T kind="meta">Your account name</T>
          </View>
          <Button title="Copy" icon="copy-outline" kind="ghost" compact onPress={() => void copy()} />
        </Card>
      )}

    </Screen>
  );
}

function ResultAction({ result, busy, onSend }: { result: SearchResult; busy: boolean; onSend: () => void }) {
  switch (result.relationship) {
    case 'self':
      return <StatusChip label="This is you" tone="neutral" />;
    case 'sent':
      return <StatusChip label="Requested" tone="weekly" icon="time-outline" />;
    case 'received':
      return <Button title="Review request" kind="secondary" compact onPress={() => router.push({ pathname: '/friends/people', params: { tab: 'requests' } })} />;
    case 'friends':
      return <Button title="View friend" kind="secondary" compact onPress={() => router.push({ pathname: '/friend/[name]', params: { name: result.name } })} />;
    default:
      return <Button title={busy ? 'Sending…' : 'Send request'} icon="person-add-outline" compact disabled={busy} onPress={onSend} />;
  }
}

const styles = StyleSheet.create({
  mine: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md },
  grow: { flex: 1, gap: 2 },
  search: { gap: space.md, borderRadius: radius.md },
  result: { gap: space.md, borderRadius: radius.md },
  action: { alignSelf: 'flex-start' },
});
