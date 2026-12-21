import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { setBaseAllowance, setOffers, setSelectedApps, setTheme } from '@/domain/commands';
import type { ThemePreference } from '@/domain/types';
import { enabledApps } from '@/domain/economy';
import { refreshFriends, useFriends } from '@/state/friends';
import { storageIsDurable, useStore, type FieldError, type Result } from '@/state/store';
import { deleteAllData, useSync } from '@/state/sync';
import { SyncError } from '@/sync/remote';
import { AppPicker, type PickedApp } from '@/ui/app-picker';
import { Button, Card, ConfirmDialog, Field, Row, Screen, SectionLabel, Segmented, DemoBanner, T } from '@/ui/components';
import { SyncCard } from '@/ui/sync-card';
import { usePalette } from '@/ui/theme';
import { toast } from '@/ui/toast';

/** Settings (addendum A4 §5): Sync, Appearance, Screen time (allowance, apps, prices) and Data. */
export default function Settings() {
  const s = useStore((st) => st.snapshot);
  const run = useStore((st) => st.run);
  const p = usePalette();

  const [minutes, setMinutes] = useState(String(s.settings.baseDailyMinutes));
  const [apps, setApps] = useState<PickedApp[]>(enabledApps(s.apps).map((a) => ({ appRef: a.appRef, label: a.label })));
  const [offers, setOffersDraft] = useState(s.settings.offers.map((o) => ({ ...o, minutes: String(o.minutes), coins: String(o.coins) })));
  const [error, setError] = useState<FieldError>();
  const errorAt = (field: string) => (error?.field === field ? error.message : undefined);
  /** Success is a short message; a problem stays at its field until you change it. */
  const report = (res: Result, saved: string) => {
    if (res.ok) toast(saved);
    else if (res.field) setError({ field: res.field, message: res.message });
    else toast(res.message, 'error');
  };
  const [confirmErase, setConfirmErase] = useState(false);
  const synced = useSync((st) => st.status !== 'off');
  const friendsRefreshing = useFriends((st) => st.refreshing);

  const known = s.apps.map((a) => ({ appRef: a.appRef, label: a.label }));

  const openFriendSharing = async () => {
    if (useFriends.getState().me === undefined) await refreshFriends();
    const { me, refreshError } = useFriends.getState();
    if (me === undefined) {
      toast(refreshError?.message ?? 'Could not load sharing settings. Try again.', 'error');
      return;
    }
    router.push(me ? '/friends/sharing' : { pathname: '/friends/name', params: { next: 'sharing' } });
  };

  const saveMinutes = async () => {
    setError(undefined);
    const res = await run((st, c) => setBaseAllowance(st, c, Number(minutes)));
    report(res, 'Daily allowance saved');
  };
  const saveApps = async () => {
    if (apps.length === 0) return setError({ field: 'apps', message: 'Select at least one app.' });
    setError(undefined);
    const res = await run((st, c) => setSelectedApps(st, c, apps));
    report(res, 'Restricted apps saved');
  };
  const editOffer = (index: number, patch: { minutes?: string; coins?: string }) => {
    setOffersDraft(offers.map((x, j) => (j === index ? { ...x, ...patch } : x)));
    setError(undefined);
  };
  const saveOffers = async () => {
    setError(undefined);
    const parsed = offers.map((o) => ({ id: o.id, minutes: Number(o.minutes), coins: Number(o.coins) }));
    const res = await run((st, c) => setOffers(st, c, parsed));
    report(res, 'Prices saved');
  };

  return (
    <Screen edges={['bottom']}>
      {/* First, so the "not backed up" dot on Today leads straight to it. */}
      <SectionLabel>Sync</SectionLabel>
      <SyncCard />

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
          onChangeText={(v) => { setMinutes(v); setError(undefined); }}
          numeric
          error={errorAt('minutes')}
          hint="Shared by all restricted apps. Changes apply to today immediately."
        />
        <Button title="Save allowance" kind="secondary" compact onPress={saveMinutes} style={{ alignSelf: 'flex-start' }} />
      </Card>

      <Card>
        <T kind="bodyStrong">Restricted apps</T>
        <AppPicker value={apps} onChange={(next) => { setApps(next); setError(undefined); }} known={known} />
        <T kind="small">
          Removing an app stops tracking it from now on. Minutes it already used today still count — time is never refunded.
        </T>
        {errorAt('apps') && <View accessibilityLiveRegion="polite"><T kind="small" color={p.roseInk}>{errorAt('apps')}</T></View>}
        <Button title="Save apps" kind="secondary" compact onPress={saveApps} style={{ alignSelf: 'flex-start' }} />
      </Card>

      <Card>
        <T kind="bodyStrong">Time pack prices</T>
        {offers.map((o, i) => (
          <Row key={o.id} style={{ alignItems: 'flex-start' }}>
            <View style={{ flex: 1 }}>
              <Field label="Minutes" value={o.minutes} numeric error={errorAt(`${o.id}.minutes`)} onChangeText={(v) => editOffer(i, { minutes: v })} />
            </View>
            <View style={{ flex: 1 }}>
              <Field label="Coins" value={o.coins} numeric error={errorAt(`${o.id}.coins`)} onChangeText={(v) => editOffer(i, { coins: v })} />
            </View>
          </Row>
        ))}
        <Button title="Save prices" kind="secondary" compact onPress={saveOffers} style={{ alignSelf: 'flex-start' }} />
      </Card>

      <SectionLabel>Friends</SectionLabel>
      <Card>
        <T kind="bodyStrong">Activity sharing</T>
        <T kind="small">{synced ? 'Choose which quests and milestones friends can see.' : 'Sign in under Sync to manage what friends can see.'}</T>
        {synced && (
          <Button title="Sharing settings" icon="options-outline" kind="secondary" compact disabled={friendsRefreshing}
            onPress={() => void openFriendSharing()} style={{ alignSelf: 'flex-start' }} />
        )}
      </Card>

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
      <Button title="Delete all data" kind="danger" icon="trash-outline" onPress={() => setConfirmErase(true)} />

      <ConfirmDialog
        visible={confirmErase}
        title="Delete all data?"
        body={synced
          ? 'Goals, quests, coins, purchases and usage are deleted from this device and from the cloud, including its backups, and this device signs out. This can\'t be undone. Other devices that are still signed in keep their own copy and would upload it again, so sign out there first.'
          : 'Goals, quests, coins, purchases and usage are permanently deleted from this device. This can\'t be undone.'}
        confirmLabel="Delete everything"
        kind="danger"
        onCancel={() => setConfirmErase(false)}
        onConfirm={async () => {
          setConfirmErase(false);
          try {
            await deleteAllData(); // route guard returns to onboarding
          } catch (e) {
            toast(e instanceof SyncError ? `Nothing was deleted. ${e.message}` : "Nothing was deleted. Try again.", 'error');
          }
        }}
      />
    </Screen>
  );
}
