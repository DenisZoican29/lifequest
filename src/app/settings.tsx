import { useState } from 'react';
import { View } from 'react-native';

import { setBaseAllowance, setOffers, setSelectedApps, setTheme } from '@/domain/commands';
import type { ThemePreference } from '@/domain/types';
import { enabledApps } from '@/domain/economy';
import { storageIsDurable, useStore } from '@/state/store';
import { deleteCloudData, signOut, useSync } from '@/state/sync';
import { SyncError } from '@/sync/remote';
import { AppPicker, type PickedApp } from '@/ui/app-picker';
import { Button, Card, ConfirmDialog, Field, Row, Screen, SectionLabel, Segmented, DemoBanner, T } from '@/ui/components';
import { SyncCard } from '@/ui/sync-card';
import { toast } from '@/ui/toast';

/** Settings (addendum A4 §5): Appearance, Screen time (allowance, apps, prices) and Data. */
export default function Settings() {
  const s = useStore((st) => st.snapshot);
  const run = useStore((st) => st.run);

  const [minutes, setMinutes] = useState(String(s.settings.baseDailyMinutes));
  const [apps, setApps] = useState<PickedApp[]>(enabledApps(s.apps).map((a) => ({ appRef: a.appRef, label: a.label })));
  const [offers, setOffersDraft] = useState(s.settings.offers.map((o) => ({ ...o, minutes: String(o.minutes), coins: String(o.coins) })));
  const [confirmErase, setConfirmErase] = useState(false);
  const [confirmDeleteCloud, setConfirmDeleteCloud] = useState(false);
  const synced = useSync((st) => st.status !== 'off');

  const known = s.apps.map((a) => ({ appRef: a.appRef, label: a.label }));

  const saveMinutes = async () => {
    const res = await run((st, c) => setBaseAllowance(st, c, Number(minutes)));
    toast(res.ok ? 'Daily allowance saved' : res.message, res.ok ? 'success' : 'error');
  };
  const saveApps = async () => {
    if (apps.length === 0) return toast('Select at least one app', 'error');
    const res = await run((st, c) => setSelectedApps(st, c, apps));
    toast(res.ok ? 'Restricted apps saved' : res.message, res.ok ? 'success' : 'error');
  };
  const saveOffers = async () => {
    const parsed = offers.map((o) => ({ id: o.id, minutes: Number(o.minutes), coins: Number(o.coins) }));
    const res = await run((st, c) => setOffers(st, c, parsed));
    toast(res.ok ? 'Prices saved' : res.message, res.ok ? 'success' : 'error');
  };

  return (
    <Screen edges={['bottom']}>
      <SectionLabel>Appearance</SectionLabel>
      <Segmented<ThemePreference>
        value={s.settings.theme}
        onChange={async (theme) => {
          const res = await run((st, c) => setTheme(st, c, theme));
          if (!res.ok) toast(res.message, 'error');
        }}
        options={[
          { value: 'system', label: 'System' },
          { value: 'light', label: 'Light' },
          { value: 'dark', label: 'Dark' },
        ]}
      />

      <SectionLabel>Screen time</SectionLabel>
      <DemoBanner compact />
      <Card>
        <T kind="bodyStrong">Daily allowance</T>
        <Field
          label="Free minutes per day"
          value={minutes}
          onChangeText={setMinutes}
          numeric
          hint="Shared by all restricted apps. Changes apply to today immediately."
        />
        <Button title="Save allowance" kind="secondary" compact onPress={saveMinutes} style={{ alignSelf: 'flex-start' }} />
      </Card>

      <Card>
        <T kind="bodyStrong">Restricted apps</T>
        <AppPicker value={apps} onChange={setApps} known={known} />
        <T kind="small">
          Removing an app stops tracking it from now on. Minutes it already used today still count — time is never refunded.
        </T>
        <Button title="Save apps" kind="secondary" compact onPress={saveApps} style={{ alignSelf: 'flex-start' }} />
      </Card>

      <Card>
        <T kind="bodyStrong">Time pack prices</T>
        {offers.map((o, i) => (
          <Row key={o.id} style={{ alignItems: 'flex-start' }}>
            <View style={{ flex: 1 }}>
              <Field label="Minutes" value={o.minutes} numeric onChangeText={(v) => setOffersDraft(offers.map((x, j) => (j === i ? { ...x, minutes: v } : x)))} />
            </View>
            <View style={{ flex: 1 }}>
              <Field label="Coins" value={o.coins} numeric onChangeText={(v) => setOffersDraft(offers.map((x, j) => (j === i ? { ...x, coins: v } : x)))} />
            </View>
          </Row>
        ))}
        <Button title="Save prices" kind="secondary" compact onPress={saveOffers} style={{ alignSelf: 'flex-start' }} />
      </Card>

      <SectionLabel>Sync</SectionLabel>
      <SyncCard />

      <SectionLabel>Data</SectionLabel>
      <Card>
        <T kind="muted">
          {!storageIsDurable
            ? 'This build keeps data in memory only — it will be lost when the app closes.'
            : synced
              ? 'Saved on this device and synced to your account.'
              : 'Saved only on this device. Clearing site data erases it. Sign in to sync to keep a copy in the cloud.'}
        </T>
        <T kind="small">Each side quest has a deadline warning (1 day before unless you change it, e.g. 2 weeks for an oil change). The warning icon appears on Today and Quests from then on. Push notifications come with the phone app.</T>
      </Card>
      <Button title="Erase all data" kind="danger" icon="trash-outline" onPress={() => setConfirmErase(true)} />
      {synced && (
        <Button title="Delete my cloud data" kind="danger" icon="cloud-offline-outline" onPress={() => setConfirmDeleteCloud(true)} />
      )}

      <ConfirmDialog
        visible={confirmErase}
        title="Erase everything?"
        body={synced
          ? 'Goals, quests, coins, purchases and usage will be deleted from this device, and it signs out. The copy in the cloud stays.'
          : 'Goals, quests, coins, purchases and usage will be permanently deleted from this browser.'}
        confirmLabel="Erase"
        kind="danger"
        onCancel={() => setConfirmErase(false)}
        onConfirm={async () => {
          setConfirmErase(false);
          // Sign out first, so the erase stays on this device instead of syncing to every device (FR-S6).
          await signOut();
          await useStore.getState().eraseAll(); // route guard returns to onboarding
        }}
      />

      <ConfirmDialog
        visible={confirmDeleteCloud}
        title="Delete your cloud data?"
        body="The copy in the cloud and its backups are deleted, and this device signs out. Your data on this device stays. Other devices that are still signed in will upload their copy again on their next sync, so sign out there first if the cloud should stay empty."
        confirmLabel="Delete"
        kind="danger"
        onCancel={() => setConfirmDeleteCloud(false)}
        onConfirm={async () => {
          setConfirmDeleteCloud(false);
          try {
            await deleteCloudData();
            toast('Cloud data deleted. You are signed out');
          } catch (e) {
            toast(e instanceof SyncError ? e.message : "Couldn't delete the cloud data. Try again.", 'error');
          }
        }}
      />
    </Screen>
  );
}
