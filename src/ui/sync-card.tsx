import { formatDistanceToNow } from 'date-fns';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { finishWithTokens, useSignInOutcome } from '@/state/sign-in';
import { finishConnect, signOut, sync, useSync } from '@/state/sync';
import type { Account, Tokens } from '@/sync/auth';
import type { ConnectMode } from '@/sync/engine';
import { SyncError } from '@/sync/remote';
import { Mascot } from '@/ui/art';
import { SignedInDevices } from '@/ui/signed-in-devices';
import { Button, Card, ConfirmDialog, Row, T } from '@/ui/components';
import { space, usePalette } from '@/ui/theme';
import { toast } from '@/ui/toast';
import { useSignIn } from '@/ui/use-sign-in';

const message = (e: unknown) => (e instanceof SyncError ? e.message : "Couldn't turn on sync. Please try again.");
const who = (a?: Account) => a?.email ?? a?.name ?? 'your account';

/** Sync across devices (addendum A6): sign in with an email code, or see the sync status. */
export function SyncCard({ forFriends = false }: { forFriends?: boolean } = {}) {
  const status = useSync((s) => s.status);
  const connected = useSignInOutcome((o) => o.connected);
  // A finished sign-in (also one that finished after the web page came back) says so once.
  useEffect(() => {
    if (!connected) return;
    toast(`Syncing as ${who(connected)}`);
    useSignInOutcome.setState({ connected: undefined });
  }, [connected]);
  return status === 'off' ? <SignInCard forFriends={forFriends} /> : <SyncStatus />;
}

/** Runs a sign-in from a tap. On the web the page leaves for the sign-in service here. */
async function runSignIn(signIn: () => Promise<Tokens | null>) {
  useSignInOutcome.setState({ error: undefined });
  try {
    const tokens = await signIn();
    if (tokens) await finishWithTokens(tokens);
  } catch (e) {
    useSignInOutcome.setState({ error: message(e) });
  }
}

function SignInCard({ forFriends }: { forFriends: boolean }) {
  const p = usePalette();
  const existing = useSignIn('sign-in');
  const create = useSignIn('create');
  const { busy, error, choose } = useSignInOutcome();

  const connect = async (mode: ConnectMode) => {
    const account = choose!;
    useSignInOutcome.setState({ choose: undefined, busy: true });
    try {
      await finishConnect(account, mode);
      useSignInOutcome.setState({ connected: account });
    } catch (e) {
      useSignInOutcome.setState({ error: message(e) });
    } finally {
      useSignInOutcome.setState({ busy: false });
    }
  };

  return (
    <>
      <Card tone={forFriends ? 'sky' : 'surface'}>
        {forFriends ? (
          <Row gap={space.md}>
            <View style={{ flex: 1, gap: space.xs }}>
              <T kind="h3" accessibilityRole="header">Sign in to connect with friends</T>
              <T kind="small">Use your LifeQuest account to add friends by account name and see what they share.</T>
            </View>
            <Mascot size={64} />
          </Row>
        ) : (
          <>
            <T kind="bodyStrong">Sign in to sync</T>
            <T kind="small">Keep the same quests, goals and coins on all your devices. No password: we email you a code.</T>
          </>
        )}
        {error && <T kind="small" color={p.roseInk}>{error}</T>}
        <Button
          title={busy ? 'Connecting…' : 'Continue with email'}
          icon="mail-outline"
          compact
          disabled={busy || !existing.ready}
          onPress={() => void runSignIn(existing.signIn)}
          style={{ alignSelf: 'flex-start' }}
        />
        {/* The sign-in service keeps signing in and creating an account apart; this opens the latter. */}
        <Button
          title="New here? Create an account"
          kind="tertiary"
          compact
          disabled={busy || !create.ready}
          onPress={() => void runSignIn(create.signIn)}
          style={{ alignSelf: 'flex-start' }}
        />
      </Card>

      <ConfirmDialog
        visible={!!choose}
        title="Keep the data on this device?"
        body="Your account already has LifeQuest data in the cloud, and so does this device. Combining keeps everything from both."
        confirmLabel="Combine both"
        onConfirm={() => void connect('merge')}
        onCancel={() => {
          useSignInOutcome.setState({ choose: undefined });
          void signOut();
        }}>
        <View style={{ gap: space.xs, marginTop: space.sm }}>
          <Button title="Use only the cloud copy" kind="secondary" onPress={() => void connect('adopt')} />
          <T kind="small">Deletes the quests, goals and coins that are only on this device. This can’t be undone.</T>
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
  const reauthError = useSignInOutcome((o) => o.error);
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
          <Button title="Sign in again" icon="mail-outline" compact disabled={!ready} onPress={() => void runSignIn(signIn)} />
          <Button title="Sign out" kind="tertiary" compact onPress={() => setConfirmSignOut(true)} />
        </Row>
      ) : (
        <Row style={{ flexWrap: 'wrap' }}>
          <Button title="Sync now" icon="sync-outline" kind="secondary" compact disabled={status === 'syncing'} onPress={() => void sync.sync()} />
          <Button title="Sign out" kind="tertiary" compact onPress={() => setConfirmSignOut(true)} />
        </Row>
      )}
      {!signedOut && <SignedInDevices />}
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
