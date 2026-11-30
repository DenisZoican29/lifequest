import { formatDistanceToNow } from 'date-fns';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { completeSignIn, finishConnect, signOut, sync, useSync } from '@/state/sync';
import type { Account } from '@/sync/auth';
import type { ConnectMode } from '@/sync/engine';
import { SyncError } from '@/sync/remote';
import { Button, Card, ConfirmDialog, Row, T } from '@/ui/components';
import { space, usePalette } from '@/ui/theme';
import { toast } from '@/ui/toast';
import { useSignIn } from '@/ui/use-sign-in';

const message = (e: unknown) => (e instanceof SyncError ? e.message : "Couldn't turn on sync. Please try again.");
const who = (a?: Account) => a?.email ?? a?.name ?? 'your account';

/** Sync across devices (addendum A6): sign in with an email code, or see the sync status. */
export function SyncCard() {
  const status = useSync((s) => s.status);
  return status === 'off' ? <SignInCard /> : <SyncStatus />;
}

function SignInCard() {
  const p = usePalette();
  const existing = useSignIn('sign-in');
  const create = useSignIn('create');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [choose, setChoose] = useState<Account>();

  const start = async (page: typeof existing) => {
    setError(undefined);
    try {
      const tokens = await page.signIn();
      if (!tokens) return;
      setBusy(true);
      const result = await completeSignIn(tokens);
      if (result.kind === 'choose') return setChoose(result.account);
      toast(`Syncing as ${who(result.account)}`);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const connect = async (mode: ConnectMode) => {
    const account = choose!;
    setChoose(undefined);
    setBusy(true);
    try {
      await finishConnect(account, mode);
      toast(`Syncing as ${who(account)}`);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Card>
        <T kind="bodyStrong">Sign in to sync</T>
        <T kind="small">Keep the same quests, goals and coins on all your devices. No password: we email you a code.</T>
        {error && <T kind="small" color={p.roseInk}>{error}</T>}
        <Button
          title={busy ? 'Connecting…' : 'Continue with email'}
          icon="mail-outline"
          compact
          disabled={busy || !existing.ready}
          onPress={() => void start(existing)}
          style={{ alignSelf: 'flex-start' }}
        />
        {/* The sign-in service keeps signing in and creating an account apart; this opens the latter. */}
        <Button
          title="New here? Create an account"
          kind="tertiary"
          compact
          disabled={busy || !create.ready}
          onPress={() => void start(create)}
          style={{ alignSelf: 'flex-start' }}
        />
      </Card>

      <ConfirmDialog
        visible={!!choose}
        title="Both have data"
        body="Your account already has LifeQuest data in the cloud, and so does this device."
        confirmLabel="Combine both"
        onConfirm={() => void connect('merge')}
        onCancel={() => {
          setChoose(undefined);
          void signOut();
        }}>
        <View style={{ gap: space.xs, marginTop: space.sm }}>
          <Button title="Use the cloud copy" kind="secondary" onPress={() => void connect('adopt')} />
          <T kind="small">Replaces the quests, goals and coins on this device with the ones in the cloud.</T>
        </View>
      </ConfirmDialog>
    </>
  );
}

function SyncStatus() {
  const p = usePalette();
  const { status, account, lastSyncedAt, error, errorCode } = useSync();
  const { ready, signIn } = useSignIn('resume');
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [reauthError, setReauthError] = useState<string>();
  const largeDelete = status === 'error' && errorCode === 'large-delete';
  const signedOut = status === 'error' && errorCode === 'auth';
  // Re-render each minute so "2 minutes ago" stays true.
  const [, refresh] = useState(0);
  useEffect(() => {
    const id = setInterval(() => refresh((n) => n + 1), 60_000);
    return () => clearInterval(id);
  }, []);

  const line = status === 'syncing'
    ? 'Syncing…'
    : lastSyncedAt
      ? `Last synced ${formatDistanceToNow(new Date(lastSyncedAt), { addSuffix: true })}`
      : 'Not synced yet';

  const signInAgain = async () => {
    setReauthError(undefined);
    try {
      const tokens = await signIn();
      if (!tokens) return;
      const result = await completeSignIn(tokens);
      if (result.kind === 'connected') toast(`Syncing as ${who(result.account)}`);
    } catch (e) {
      setReauthError(message(e));
    }
  };

  return (
    <Card>
      <T kind="bodyStrong">Sync across devices</T>
      <T kind="small">Synced as {who(account)}</T>
      <T kind="meta">{line}</T>
      {status === 'error' && error && <T kind="small" color={p.roseInk}>{error}</T>}
      {reauthError && <T kind="small" color={p.roseInk}>{reauthError}</T>}
      {largeDelete ? (
        <Row style={{ flexWrap: 'wrap' }}>
          <Button
            title="Keep everything"
            icon="shield-checkmark-outline"
            compact
            onPress={async () => {
              await sync.resolveLargeDelete('keep-all');
              if (useSync.getState().status === 'idle') toast('Everything was kept');
            }}
          />
          <Button title="Remove them" kind="tertiary" compact onPress={() => setConfirmRemove(true)} />
        </Row>
      ) : signedOut ? (
        <Row style={{ flexWrap: 'wrap' }}>
          <Button title="Sign in again" icon="mail-outline" compact disabled={!ready} onPress={signInAgain} />
          <Button title="Sign out" kind="tertiary" compact onPress={() => setConfirmSignOut(true)} />
        </Row>
      ) : (
        <Row style={{ flexWrap: 'wrap' }}>
          <Button title="Sync now" icon="sync-outline" kind="secondary" compact disabled={status === 'syncing'} onPress={() => void sync.sync()} />
          <Button title="Sign out" kind="tertiary" compact onPress={() => setConfirmSignOut(true)} />
        </Row>
      )}
      <ConfirmDialog
        visible={confirmRemove}
        title="Remove these items everywhere?"
        body="They are removed from this device, from the cloud and, on their next sync, from your other devices. Choose this only if you deleted them on purpose."
        confirmLabel="Remove"
        onConfirm={async () => {
          setConfirmRemove(false);
          await sync.resolveLargeDelete('delete');
          if (useSync.getState().status === 'idle') toast('Removed');
        }}
        onCancel={() => setConfirmRemove(false)}
      />
      <ConfirmDialog
        visible={confirmSignOut}
        title="Sign out on this device?"
        body="Your data stays on this device and in the cloud. Changes here won't sync until you sign in again."
        confirmLabel="Sign out"
        onConfirm={async () => {
          setConfirmSignOut(false);
          await signOut();
          toast('Signed out. Sync is off on this device');
        }}
        onCancel={() => setConfirmSignOut(false)}
      />
    </Card>
  );
}
