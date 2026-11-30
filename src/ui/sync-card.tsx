import { formatDistanceToNow } from 'date-fns';
import { useEffect, useState } from 'react';
import { Linking, View } from 'react-native';

import { sync, useSync } from '@/state/sync';
import type { ConnectMode } from '@/sync/engine';
import { SyncError } from '@/sync/github';
import { Button, Card, ConfirmDialog, DisclosureCard, Field, Row, T } from '@/ui/components';
import { space, usePalette } from '@/ui/theme';
import { toast } from '@/ui/toast';

const NEW_REPO_URL = 'https://github.com/new';
const NEW_TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';

const message = (e: unknown) => (e instanceof SyncError ? e.message : 'Could not connect. Please try again.');

/** Sync with GitHub (addendum A5): connect a private repo, or see the sync status. */
export function SyncCard() {
  const status = useSync((s) => s.status);
  return status === 'off' ? <ConnectSync /> : <SyncStatus />;
}

function ConnectSync() {
  const p = usePalette();
  const [repo, setRepo] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [choose, setChoose] = useState(false);
  const [help, setHelp] = useState(false);

  const connect = async (mode: ConnectMode) => {
    setChoose(false);
    setBusy(true);
    setError(undefined);
    try {
      await sync.connect(repo, token, mode);
      toast('Sync is on');
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const { remoteHasData, localHasData } = await sync.probe(repo, token);
      setBusy(false);
      if (remoteHasData && localHasData) return setChoose(true);
      await connect('merge');
    } catch (e) {
      setBusy(false);
      setError(message(e));
    }
  };

  return (
    <>
      <Card>
        <T kind="bodyStrong">Sync with GitHub</T>
        <T kind="small">Keep the same quests, goals and coins on all your devices, saved in a private GitHub repo you own.</T>
        <View>
          <Field label="Repository" value={repo} onChangeText={setRepo} placeholder="your-name/lifequest-data" plain />
          <Field label="Access token" value={token} onChangeText={setToken} placeholder="github_pat_…" secure />
          {error && <T kind="small" color={p.roseInk}>{error}</T>}
        </View>
        <Button
          title={busy ? 'Connecting…' : 'Connect'}
          icon="sync-outline"
          compact
          disabled={busy || !repo.trim() || !token.trim()}
          onPress={start}
          style={{ alignSelf: 'flex-start' }}
        />
      </Card>

      <DisclosureCard title="How to set it up" summary="A private repo and a token, once" expanded={help} onPress={() => setHelp(!help)}>
        <View style={{ gap: space.sm }}>
          <Step n={1}>Create a new private repository on GitHub, for example lifequest-data.</Step>
          <Step n={2}>Create a fine-grained token. Under Repository access choose Only select repositories and pick that repo.</Step>
          <Step n={3}>Under Permissions, set Contents to Read and write. Pick an expiry date you are happy with.</Step>
          <Step n={4}>Paste the repo name and the token here. Do the same on each device.</Step>
          <Row style={{ flexWrap: 'wrap' }}>
            <Button title="New repo" icon="open-outline" kind="secondary" compact onPress={() => void Linking.openURL(NEW_REPO_URL)} />
            <Button title="New token" icon="open-outline" kind="secondary" compact onPress={() => void Linking.openURL(NEW_TOKEN_URL)} />
          </Row>
        </View>
      </DisclosureCard>

      <ConfirmDialog
        visible={choose}
        title="Both have data"
        body="GitHub already has LifeQuest data, and so does this device."
        confirmLabel="Combine both"
        onConfirm={() => void connect('merge')}
        onCancel={() => setChoose(false)}>
        <View style={{ gap: space.xs, marginTop: space.sm }}>
          <Button title="Use the GitHub copy" kind="secondary" onPress={() => void connect('adopt')} />
          <T kind="small">Replaces the quests, goals and coins on this device with the ones on GitHub.</T>
        </View>
      </ConfirmDialog>
    </>
  );
}

function Step({ n, children }: { n: number; children: string }) {
  return (
    <Row style={{ alignItems: 'flex-start' }}>
      <T kind="small" style={{ width: 18 }}>{n}.</T>
      <T kind="small" style={{ flex: 1 }}>{children}</T>
    </Row>
  );
}

function SyncStatus() {
  const p = usePalette();
  const { status, repo, lastSyncedAt, error, errorCode } = useSync();
  const [confirm, setConfirm] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const largeDelete = status === 'error' && errorCode === 'large-delete';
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
      <T kind="bodyStrong">Sync with GitHub</T>
      <T kind="small">Synced with {repo}</T>
      <T kind="meta">{line}</T>
      {status === 'error' && error && <T kind="small" color={p.roseInk}>{error}</T>}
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
      ) : (
        <Row style={{ flexWrap: 'wrap' }}>
          <Button title="Sync now" icon="sync-outline" kind="secondary" compact disabled={status === 'syncing'} onPress={() => void sync.sync()} />
          <Button title="Disconnect" kind="tertiary" compact onPress={() => setConfirm(true)} />
        </Row>
      )}
      <ConfirmDialog
        visible={confirmRemove}
        title="Remove these items everywhere?"
        body="They are removed from this device, from GitHub and, on their next sync, from your other devices. Choose this only if you deleted them on purpose."
        confirmLabel="Remove"
        onConfirm={async () => {
          setConfirmRemove(false);
          await sync.resolveLargeDelete('delete');
          if (useSync.getState().status === 'idle') toast('Removed');
        }}
        onCancel={() => setConfirmRemove(false)}
      />
      <ConfirmDialog
        visible={confirm}
        title="Stop syncing this device?"
        body="Your data stays on this device and on GitHub. Changes here won't be saved to GitHub any more."
        confirmLabel="Disconnect"
        onConfirm={async () => {
          setConfirm(false);
          await sync.disconnect();
          toast('Sync is off on this device');
        }}
        onCancel={() => setConfirm(false)}
      />
    </Card>
  );
}
