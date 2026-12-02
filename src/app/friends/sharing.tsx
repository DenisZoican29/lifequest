import { router, Stack, useNavigation } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Switch, View } from 'react-native';

import { FriendsError, type Sharing } from '@/social/api';
import { saveSharing, useFriends } from '@/state/friends';
import { Button, Card, ConfirmDialog, FormFooter, Screen, T } from '@/ui/components';
import { space, usePalette } from '@/ui/theme';
import { toast } from '@/ui/toast';

type Draft = Pick<Sharing, 'completions' | 'milestones' | 'titles'>;

/**
 * Sharing (spec: Sharing choices): everything starts off. Turning a type on shares only new
 * actions; turning it off hides earlier ones too. Leaving with unsaved edits asks first.
 */
export default function SharingSettings() {
  const p = usePalette();
  // Typed loosely: expo-router's navigation object does carry React Navigation's beforeRemove event.
  const navigation = useNavigation() as unknown as {
    addListener: (event: 'beforeRemove', cb: (e: { preventDefault(): void; data: { action: unknown } }) => void) => () => void;
    dispatch: (action: unknown) => void;
  };
  const me = useFriends((s) => s.me);
  const saved: Draft = { completions: !!me?.sharing.completions, milestones: !!me?.sharing.milestones, titles: !!me?.sharing.titles };
  const [draft, setDraft] = useState<Draft>(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [leaving, setLeaving] = useState<{ action: unknown }>();
  const dirty = draft.completions !== saved.completions || draft.milestones !== saved.milestones || draft.titles !== saved.titles;
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  // Back with unsaved edits offers Keep editing or Discard.
  useEffect(() => {
    return navigation.addListener('beforeRemove', (e) => {
      if (!dirtyRef.current) return;
      e.preventDefault();
      setLeaving({ action: e.data.action });
    });
  }, [navigation]);

  if (!me) {
    router.replace({ pathname: '/friends/name', params: { next: 'sharing' } });
    return null;
  }

  const save = async () => {
    setSaving(true);
    setError(undefined);
    try {
      await saveSharing({ ...draft, titles: draft.completions && draft.titles });
      dirtyRef.current = false;
      toast('Sharing saved');
      if (router.canGoBack()) router.back();
      else router.replace('/friends' as '/friends/index');
    } catch (e) {
      setError(e instanceof FriendsError ? e.message : "Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const toggle = (key: keyof Draft, label: string, body: string, disabled = false) => (
    <Card style={styles.row}>
      <View style={styles.grow}>
        <T kind="bodyStrong" color={disabled ? p.muted : undefined}>{label}</T>
        <T kind="small">{body}</T>
      </View>
      <Switch
        accessibilityLabel={label}
        value={draft[key] && !disabled}
        disabled={disabled}
        trackColor={{ true: p.forest, false: p.track }}
        onValueChange={(on) => setDraft((d) => ({ ...d, [key]: on }))}
      />
    </Card>
  );

  return (
    <Screen
      edges={['bottom']}
      footer={(
        <FormFooter>
          <Button title={saving ? 'Saving…' : 'Save'} icon="checkmark" onPress={save} disabled={saving || !dirty} />
        </FormFooter>
      )}>
      <Stack.Screen options={{ title: 'Sharing' }} />
      <T kind="small">Choose what your friends can see. Only actions after you turn sharing on are shared. Coins, screen time and descriptions always stay private.</T>
      {toggle('completions', 'Quest completions', 'Friends see "finished a main quest" when you complete one.')}
      {toggle('titles', 'Include quest titles', 'Also show which quest, like "Morning stretch".', !draft.completions)}
      {toggle('milestones', 'Goal milestones', 'Friends see "reached a goal" when you complete a goal.')}
      {error && <T kind="small" color={p.roseInk}>{error}</T>}
      <ConfirmDialog
        visible={!!leaving}
        title="Discard your changes?"
        body="Your sharing choices haven't been saved."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        kind="danger"
        onCancel={() => setLeaving(undefined)}
        onConfirm={() => {
          const action = leaving?.action;
          dirtyRef.current = false;
          setLeaving(undefined);
          if (action) navigation.dispatch(action);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  grow: { flex: 1, gap: 2 },
});
