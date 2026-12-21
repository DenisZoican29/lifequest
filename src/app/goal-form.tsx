import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { createGoal, updateGoal, type GoalInput } from '@/domain/commands';
import { useStore, useToday, type FieldError } from '@/state/store';
import { goalInitials } from '@/domain/goal-mark';
import { GOAL_COLOR_COUNT, goalSlots } from '@/domain/goal-share';
import type { Goal } from '@/domain/types';
import { Button, Card, Field, FormFooter, Ionicons, Screen, T } from '@/ui/components';
import { goalColor } from '@/ui/goal-charts';
import { CalendarDateField } from '@/ui/date-field';
import { goBack } from '@/ui/go-back';
import { GOAL_ICONS, goalIconPreset, GoalMark } from '@/ui/goal-mark';
import { font, insetFocus, radius, softShadow, space, TOUCH, usePalette } from '@/ui/theme';
import { celebrate, toast } from '@/ui/toast';

/** An end goal: what you want to reach, why, and by when. Quests linked to it drive its status. */
export default function GoalForm() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const s = useStore((st) => st.snapshot);
  const run = useStore((st) => st.run);
  const today = useToday();
  const existing = id ? s.goals.find((g) => g.id === id) : undefined;

  const [title, setTitle] = useState(existing?.title ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [deadline, setDeadline] = useState(existing?.deadline ?? '');
  // Unknown stored values show as initials and are cleared on save unless a preset is picked.
  const [icon, setIcon] = useState<string | undefined>(goalIconPreset(existing?.icon) ? existing?.icon : undefined);
  const [color, setColor] = useState<number | undefined>(existing?.color);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<FieldError>();
  const p = usePalette();
  // The colour "Automatic" would give: the goal's slot with no colour chosen.
  const draft: Goal = existing
    ? { ...existing, color: undefined }
    : { id: '~new', title, description, status: 'active', createdAt: '9999', updatedAt: '9999' };
  const autoSlot = goalSlots({ ...s, goals: [...s.goals.filter((g) => g.id !== draft.id), draft] }).get(draft.id) ?? 0;
  const ring = goalColor(p, color ?? autoSlot);

  const save = async () => {
    if (saving) return;
    setError(undefined);
    const input: GoalInput = { title, description, deadline, icon, color };
    setSaving(true);
    const res = await run((st, c) => {
      const changes = existing ? updateGoal(st, c, existing.id, input) : createGoal(st, c, input);
      return { changes, value: changes.put.goals?.[0]?.id };
    });
    setSaving(false);
    if (!res.ok && res.field) return setError({ field: res.field, message: res.message });
    if (!res.ok) return toast(res.message, 'error');
    if (existing) {
      toast('Goal updated');
      return goBack();
    }
    celebrate({ kind: 'goal', title: 'Goal created', detail: 'Now link a quest to it.' });
    if (res.value) router.replace({ pathname: '/goal/[id]', params: { id: res.value } });
    else goBack();
  };

  return (
    <Screen
      edges={['bottom']}
      footer={(
        <FormFooter>
          <Button title={saving ? 'Saving…' : existing ? 'Save changes' : 'Create goal'} icon={existing ? 'checkmark' : 'add'} onPress={save} disabled={saving} />
        </FormFooter>
      )}>
      <Stack.Screen options={{ title: existing ? 'Edit goal' : 'New goal' }} />
      <Card style={{ gap: space.md }}>
        <T kind="h3" accessibilityRole="header">Goal details</T>
        <Field label="Goal" value={title} onChangeText={(v) => { setTitle(v); setError(undefined); }} error={error?.field === 'title' ? error.message : undefined} placeholder="e.g. Get a new job" />
        <Field label="Why it matters (optional)" value={description} onChangeText={setDescription} placeholder="What does done look like?" multiline />
        <IconPicker title={title} value={icon} onChange={setIcon} ring={ring} />
        <ColorPicker value={color} autoColor={goalColor(p, autoSlot)} onChange={setColor} />
        <CalendarDateField
          label="Deadline (optional)"
          value={deadline}
          onChange={(day) => { setDeadline(day); setError(undefined); }}
          onClear={() => { setDeadline(''); setError(undefined); }}
          error={error?.field === 'deadline' ? error.message : undefined}
          emptyLabel="No deadline"
          today={today}
        />
      </Card>
    </Screen>
  );
}

/**
 * Optional goal icon (addendum A3 §6): a dropdown. The field shows the current mark; opening it
 * lists **Use initials** and every preset, each with its icon. The mark is what the goal shows on
 * the overview map.
 */
function IconPicker({ title, value, onChange, ring }: { title: string; value?: string; onChange: (v: string | undefined) => void; ring: string }) {
  const p = usePalette();
  const [open, setOpen] = useState(false);
  const preset = goalIconPreset(value);
  const initials = goalInitials(title);
  const initialsLabel = initials ? `Initials (${initials})` : 'Goal flag';
  const current = preset ? preset.label : initialsLabel;
  const choose = (v: string | undefined) => {
    onChange(v);
    setOpen(false);
  };
  return (
    <View style={{ gap: 6, marginBottom: space.md }}>
      <T kind="small" color={p.ink} style={{ fontFamily: font.bold }}>
        Goal icon (optional)
      </T>
      <Pressable
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="combobox"
        aria-expanded={open}
        accessibilityLabel={`Goal icon: ${current}`}
        accessibilityHint={open ? 'Closes the icon list' : 'Opens the icon list'}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.md,
          paddingVertical: space.sm,
          paddingHorizontal: space.md,
          borderRadius: radius.md,
          borderBottomLeftRadius: open ? 0 : radius.md,
          borderBottomRightRadius: open ? 0 : radius.md,
          borderWidth: 1,
          borderColor: open ? p.forest : p.border,
          backgroundColor: p.surface,
          opacity: pressed ? 0.8 : 1,
        })}>
        <GoalMark goal={{ title: title || '?', icon: value }} size={36} ring={ring} />
        <View style={{ flex: 1, gap: 2 }}>
          <T kind="bodyStrong">{current}</T>
          <T kind="meta">Shown for this goal on your goals map.</T>
        </View>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={20} color={p.muted} aria-hidden />
      </Pressable>
      {open && (
        <View
          accessibilityRole="list"
          style={{
            marginTop: -6,
            borderWidth: 1,
            borderTopWidth: 0,
            borderColor: p.forest,
            borderBottomLeftRadius: radius.md,
            borderBottomRightRadius: radius.md,
            backgroundColor: p.surface,
            overflow: 'hidden',
            ...softShadow(p),
          }}>
          <ScrollView style={{ maxHeight: 300 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
            <IconOption
              label={initialsLabel}
              selected={!preset}
              onPress={() => choose(undefined)}
              mark={<GoalMark goal={{ title: title || '?' }} size={28} ring={ring} />}
            />
            {GOAL_ICONS.map((x) => (
              <IconOption
                key={x.key}
                label={x.label}
                selected={value === x.key}
                onPress={() => choose(x.key)}
                mark={<Ionicons name={x.icon} size={20} color={p.ink} aria-hidden />}
              />
            ))}
          </ScrollView>
        </View>
      )}
    </View>
  );
}

/** One row of the icon dropdown: the icon, its name, and a check on the current choice. */
function IconOption({ label, selected, onPress, mark }: { label: string; selected: boolean; onPress: () => void; mark: ReactNode }) {
  const p = usePalette();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      aria-pressed={selected}
      accessibilityLabel={label}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        ...insetFocus(p),
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        minHeight: TOUCH,
        paddingHorizontal: space.md,
        backgroundColor: selected ? p.mint : pressed || hovered ? p.track : 'transparent',
      })}>
      <View style={{ width: 28, alignItems: 'center' }}>{mark}</View>
      <T kind="body" style={{ flex: 1, fontFamily: selected ? font.bold : undefined }}>{label}</T>
      {selected && <Ionicons name="checkmark" size={18} color={p.forest} aria-hidden />}
    </Pressable>
  );
}

/** Names for the goal palette (`series` in the theme), in slot order. */
const COLOR_NAMES = ['Blue', 'Orange', 'Teal', 'Amber', 'Pink', 'Green', 'Violet'];

/**
 * Optional goal colour: **Automatic** (the next colour no other goal chose) or one of the palette
 * colours. It's used on the goals map, Roadmap, goal page and linked quests.
 */
function ColorPicker({ value, autoColor, onChange }: { value?: number; autoColor: string; onChange: (v: number | undefined) => void }) {
  const p = usePalette();
  const name = value === undefined ? 'Automatic' : COLOR_NAMES[value];
  return (
    <View style={{ gap: 6, marginBottom: space.md }}>
      <T kind="small" color={p.ink} style={{ fontFamily: font.bold }}>
        Goal color (optional)
      </T>
      <View role="radiogroup" aria-label="Goal color" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
        <Swatch label="Automatic" selected={value === undefined} onPress={() => onChange(undefined)}>
          <View style={{ width: 30, height: 30, borderRadius: 15, borderWidth: 2, borderStyle: 'dashed', borderColor: autoColor, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="sparkles" size={14} color={autoColor} aria-hidden />
          </View>
        </Swatch>
        {Array.from({ length: GOAL_COLOR_COUNT }, (_, i) => (
          <Swatch key={i} label={COLOR_NAMES[i]} selected={value === i} onPress={() => onChange(i)}>
            <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: goalColor(p, i), alignItems: 'center', justifyContent: 'center' }}>
              {value === i && <Ionicons name="checkmark" size={18} color="#FFFFFF" aria-hidden />}
            </View>
          </Swatch>
        ))}
      </View>
      <T kind="meta">{name} · shown on your goals map, Roadmap and linked quests.</T>
    </View>
  );
}

function Swatch({ label, selected, onPress, children }: { label: string; selected: boolean; onPress: () => void; children: ReactNode }) {
  const p = usePalette();
  return (
    <Pressable
      role="radio"
      aria-checked={selected}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        borderRadius: 22,
        borderWidth: 2,
        borderColor: selected ? p.ink : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.7 : 1,
      })}>
      {children}
    </Pressable>
  );
}
