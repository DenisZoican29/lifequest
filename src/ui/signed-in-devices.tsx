import { formatDistanceToNow } from 'date-fns';
import { useCallback, useState } from 'react';
import { View } from 'react-native';

import { auth, signOutEverywhere } from '@/state/sync';
import { SyncError } from '@/sync/remote';
import type { SignedInDevice } from '@/sync/session-api';
import { Button, ConfirmDialog, DisclosureRow, Row, T } from '@/ui/components';
import { space, usePalette } from '@/ui/theme';
import { toast } from '@/ui/toast';

const message = (e: unknown) => (e instanceof SyncError ? e.message : 'Something went wrong. Try again.');

/**
 * Settings → Sync: the devices signed in to this account, each of which can be signed out, and
 * "Sign out everywhere" (docs/spec-azure-sync.md §3a). Loaded when opened.
 */
export function SignedInDevices() {
  const p = usePalette();
  const [open, setOpen] = useState(false);
  const [devices, setDevices] = useState<SignedInDevice[]>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);

  const load = useCallback(async () => {
    setError(undefined);
    try {
      setDevices(await auth.devices());
    } catch (e) {
      setError(message(e));
    }
  }, []);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) void load();
  };

  const remove = async (d: SignedInDevice) => {
    setBusy(true);
    try {
      await auth.signOutDevice(d.id);
      setDevices((list) => list?.filter((x) => x.id !== d.id));
      toast(`Signed out ${d.device}`);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  const others = devices ? devices.length - 1 : 0;
  const summary = !devices ? 'See where you are signed in' : others > 0 ? `This device and ${others} more` : 'Only this device';

  return (
    <View style={{ gap: space.sm }}>
      <DisclosureRow title="Signed-in devices" summary={summary} expanded={open} onPress={toggle} />
      {open && (
        <View style={{ gap: space.sm }}>
          {error && <T kind="small" color={p.roseInk}>{error}</T>}
          {!devices && !error && <T kind="meta">Loading…</T>}
          {devices?.map((d) => (
            <Row key={d.id} gap={space.sm} style={{ alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <T kind="bodyStrong">{d.device}</T>
                <T kind="meta">
                  {d.current ? 'This device' : `Active ${formatDistanceToNow(new Date(d.lastActiveAt), { addSuffix: true })}`}
                  {` · signed in ${formatDistanceToNow(new Date(d.signedInAt), { addSuffix: true })}`}
                </T>
              </View>
              {!d.current && <Button title="Sign out" kind="tertiary" compact disabled={busy} onPress={() => void remove(d)} />}
            </Row>
          ))}
          <Button title="Sign out everywhere" kind="danger" icon="log-out-outline" compact disabled={busy} onPress={() => setConfirmAll(true)} style={{ alignSelf: 'flex-start' }} />
        </View>
      )}
      <ConfirmDialog
        visible={confirmAll}
        title="Sign out everywhere?"
        body="Every device signed in to this account is signed out, this one too. Your data stays on each device and in the cloud. Use this if you lost a device or see one you don't recognize."
        confirmLabel="Sign out everywhere"
        kind="danger"
        busy={busy}
        onConfirm={async () => {
          setBusy(true);
          try {
            await signOutEverywhere();
            setConfirmAll(false);
            toast('Signed out on every device');
          } catch (e) {
            setConfirmAll(false);
            setError(message(e));
          } finally {
            setBusy(false);
          }
        }}
        onCancel={() => setConfirmAll(false)}
      />
    </View>
  );
}
