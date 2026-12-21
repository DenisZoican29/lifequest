import { formatDistanceToNow } from 'date-fns';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { NUDGE_FIRST_REST_DAYS, signInNudgeDue } from '@/domain/sign-in-nudge';
import { finishWithTokens, useSignInOutcome } from '@/state/sign-in';
import { closeSignInNudge, useSignInNudge } from '@/state/sign-in-nudge';
import { useStore, useToday } from '@/state/store';
import { cancelSignIn, finishConnect, signOut, sync, useSync } from '@/state/sync';
import type { Account, Tokens } from '@/sync/auth';
import type { ConnectMode } from '@/sync/engine';
import { SyncError } from '@/sync/remote';
import { Mascot } from '@/ui/art';
import { SignedInDevices } from '@/ui/signed-in-devices';
import { Button, Card, ConfirmDialog, IconButton, Row, StatusChip, T } from '@/ui/components';
import { space, usePalette } from '@/ui/theme';
import { toast } from '@/ui/toast';
import { useSignIn } from '@/ui/use-sign-in';

const message = (e: unknown) => (e instanceof SyncError ? e.message : "Couldn't turn on sync. Please try again.");
const who = (a?: Account) => a?.email ?? a?.name ?? 'your account';

/** Sync across devices (addendum A6): sign in with an email code, or see the sync status. */
export function SyncCard({ forFriends = false }: { forFriends?: boolean } = {}) {
  const status = useSync((s) => s.status);
  return status === 'off' ? <SignInCard purpose={forFriends ? 'friends' : 'sync'} /> : <SyncStatus />;
}

/**
 * Today's part in keeping the progress safe: the offer of an account (FR-S8), or a warning when a
 * signed-in device has stopped saving to it and only the person can fix that. A sign-in started here
 * comes back here, so the card also shows its errors.
 * `onClosed` lets Today move keyboard focus on, since the button that had it is gone.
 */
export function SignInNudge({ onClosed }: { onClosed?: () => void }) {
  const s = useStore((st) => st.snapshot);
  const today = useToday();
  const signedOut = useSync((st) => st.loaded && st.status === 'off');
  // The code stays set while a sync is retried, so the warning doesn't blink.
  const problem = useSync((st) => (st.status === 'off' ? undefined : st.errorCode));
  const { loaded, rest } = useSignInNudge();
  if (problem === 'auth' || problem === 'large-delete') return <BackupStopped expired={problem === 'auth'} />;
  if (!signedOut || !loaded || !signInNudgeDue(s, today, rest)) return null;
  return <OfferAccount onClosed={onClosed} />;
}

/** A tap this soon after the card appears was meant for the quest that was there before it. */
const STRAY_TAP_MS = 700;

function OfferAccount({ onClosed }: { onClosed?: () => void }) {
  const shownAt = useRef(0);
  useEffect(() => {
    shownAt.current = Date.now();
  }, []);
  const close = async () => {
    if (Date.now() - shownAt.current < STRAY_TAP_MS) return;
    onClosed?.();
    const { days } = await closeSignInNudge();
    toast(`We'll remind you in a ${days === NUDGE_FIRST_REST_DAYS ? 'week' : 'month'}. You can also sign in from Settings.`);
  };
  return <SignInCard purpose="protect" onDismiss={() => void close()} />;
}

function BackupStopped({ expired }: { expired: boolean }) {
  const p = usePalette();
  const { ready, signIn } = useSignIn('resume');
  const { busy, error } = useSignInOutcome();
  return (
    <Card tone="rose">
      <T kind="h3" accessibilityRole="header">New progress isn’t being backed up</T>
      <T kind="small" color={p.ink}>
        {expired
          ? 'You were signed out. What you do now is saved only on this device until you sign in again.'
          : 'Syncing is paused because it would remove a lot of your data. Choose what to keep in Settings.'}
      </T>
      {error && <T kind="small" color={p.roseInk}>{error}</T>}
      <Button
        title={!expired ? 'Open Settings' : busy ? 'Connecting…' : 'Sign in again'}
        icon={expired ? 'mail-outline' : 'settings-outline'}
        compact
        disabled={expired && (busy || !ready)}
        onPress={() => (expired ? void runSignIn(signIn) : router.push('/settings'))}
        style={{ alignSelf: 'flex-start' }}
      />
    </Card>
  );
}

/**
 * Finishes a sign-in wherever the person is by then: says it worked, or asks what to do when both
 * this device and the account have data (FR-S2). Mounted once above the screens, like ToastHost.
 */
export function SignInOutcomeHost() {
  const { choose, connected, error } = useSignInOutcome();
  // The card keeps the error, but it can be off screen, and only the message is read out.
  useEffect(() => {
    if (error) toast(error, 'error');
  }, [error]);
  useEffect(() => {
    if (!connected) return;
    toast(`Your progress is now saved to ${who(connected)}`);
    useSignInOutcome.setState({ connected: undefined });
  }, [connected]);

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
    <ConfirmDialog
      visible={!!choose}
      title="Keep the data on this device?"
      body="Your account already has LifeQuest data in the cloud, and so does this device. Combining keeps everything from both."
      confirmLabel="Combine both"
      onConfirm={() => void connect('merge')}
      onCancel={() => {
        useSignInOutcome.setState({ choose: undefined });
        void cancelSignIn();
        toast('Not signed in. Nothing was changed.');
      }}>
      <View style={{ gap: space.xs, marginTop: space.sm }}>
        <Button title="Use only the cloud copy" kind="secondary" onPress={() => void connect('adopt')} />
        <T kind="small">Deletes the quests, goals and coins that are only on this device. This can’t be undone.</T>
      </View>
    </ConfirmDialog>
  );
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

function SignInCard({ purpose, onDismiss }: {
  purpose: 'sync' | 'friends' | 'protect';
  onDismiss?: () => void;
}) {
  const p = usePalette();
  const existing = useSignIn('sign-in');
  const create = useSignIn('create');
  const { busy, error } = useSignInOutcome();
  // An error belongs to the screen it happened on: leaving that card behind clears it.
  useEffect(() => () => useSignInOutcome.setState({ error: undefined }), []);
  // On Today the quests come first: a plain card without a second solid button.
  const protect = purpose === 'protect';
  // Onboarding uses this card too, before there is anything to back up.
  const onboarded = useStore((s) => s.snapshot.settings.onboarded);

  return (
    <Card tone={purpose === 'friends' ? 'sky' : 'surface'} style={protect && { gap: space.md }}>
      {protect ? (
        <View style={{ gap: space.xs }}>
          <Row gap={space.md}>
            <View style={{ flex: 1 }}>
              <T kind="h3" accessibilityRole="header">Keep your progress safe</T>
            </View>
            {onDismiss && <IconButton icon="close" label="Hide this reminder" disabled={busy} onPress={onDismiss} />}
          </Row>
          <T kind="small">Your quests, goals and coins are saved only on this device. If its data is cleared, they’re gone. An account keeps a copy you can use on any device. No password: we email you a code.</T>
        </View>
      ) : purpose === 'friends' ? (
        <Row gap={space.md}>
          <View style={{ flex: 1, gap: space.xs }}>
            <T kind="h3" accessibilityRole="header">Sign in to connect with friends</T>
            <T kind="small">Use your LifeQuest account to add friends by account name and see what they share.</T>
          </View>
          <Mascot size={64} />
        </Row>
      ) : (
        <>
          <Row style={{ flexWrap: 'wrap', justifyContent: 'space-between' }}>
            <T kind="bodyStrong">Sign in to sync</T>
            {onboarded && <StatusChip tone="due" icon="cloud-offline-outline" label="Not backed up" />}
          </Row>
          <T kind="small">Keep the same quests, goals and coins on all your devices. No password: we email you a code.</T>
        </>
      )}
      {error && <T kind="small" color={p.roseInk}>{error}</T>}
      {/* The sign-in service keeps signing in and creating an account apart. Most people who see the
          card on Today are new, and "sign in" tells a new email that no account was found. */}
      <View style={protect ? { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm } : { gap: space.sm }}>
        {(protect
          ? [{ page: create, title: 'Create an account', kind: 'secondary' as const }, { page: existing, title: 'Sign in', kind: 'ghost' as const }]
          : [{ page: existing, title: 'Continue with email', kind: 'primary' as const }, { page: create, title: 'New here? Create an account', kind: 'tertiary' as const }]
        ).map(({ page, title, kind }, i) => (
          <Button
            key={title}
            title={busy && i === 0 ? 'Connecting…' : title}
            icon={i === 0 && !protect ? 'mail-outline' : undefined}
            kind={kind}
            compact
            disabled={busy || !page.ready}
            onPress={() => void runSignIn(page.signIn)}
            style={{ alignSelf: 'flex-start' }}
          />
        ))}
      </View>
    </Card>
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
