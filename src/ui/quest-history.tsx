import { format } from 'date-fns';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { addPeriod, daysBetween, fromLocalDate } from '@/domain/dates';
import { questHistory, type QuestLog } from '@/domain/quest-history';
import type { LocalDate } from '@/domain/types';
import { useStore } from '@/state/store';

import { Button, Card, IconButton, Row, T } from './components';
import { DatePickerDialog } from './date-range-dialog';
import { QuestMark } from './goal-mark';
import { radius, space, TOUCH, usePalette } from './theme';

const DAYS = 7;
const MARK_SIZE = 28;
const EMPTY: QuestLog[] = [];

export function QuestHistory({ today, selected, onChange }: {
  today: LocalDate;
  selected?: LocalDate;
  onChange: (day: LocalDate) => void;
}) {
  const p = usePalette();
  const tasks = useStore((s) => s.snapshot.tasks);
  const occurrences = useStore((s) => s.snapshot.occurrences);
  const { days, firstDay } = useMemo(() => questHistory({ tasks, occurrences }), [tasks, occurrences]);
  const [calendarOpen, setCalendarOpen] = useState(false);

  const day = selected && selected <= today ? selected : today;
  const weekOffset = Math.floor(daysBetween(day, today) / DAYS);
  const end = addPeriod(today, 'week', -weekOffset);
  const start = addPeriod(end, 'day', 1 - DAYS);
  const first = firstDay && firstDay <= today ? firstDay : undefined;
  const from = fromLocalDate(start);
  const to = fromLocalDate(end);
  const range = `${format(from, from.getMonth() === to.getMonth() ? 'd' : 'd MMM')}–${format(to, 'd MMM')}`;
  const entries = days.get(day) ?? EMPTY;
  const mainCount = entries.filter(({ task }) => task.taskType === 'main').length;
  const selectedDate = fromLocalDate(day);
  const dayLabel = format(selectedDate, selectedDate.getFullYear() === fromLocalDate(today).getFullYear() ? 'EEEE, d MMMM' : 'EEEE, d MMMM yyyy');

  return (
    <View style={styles.section}>
      <Card style={styles.weekCard}>
        <Row gap={space.xs}>
          <IconButton icon="chevron-back" label="Earlier seven days" disabled={!first || first >= start} onPress={() => onChange(addPeriod(end, 'week', -1))} />
          <Button compact kind="ghost" icon="calendar-outline" title={range} accessibilityLabel={`Choose history date. ${range}`}
            onPress={() => setCalendarOpen(true)} style={styles.flex} />
          <IconButton icon="chevron-forward" label="Later seven days" disabled={weekOffset === 0} onPress={() => onChange(addPeriod(end, 'week', 1))} />
        </Row>
        <View style={styles.week}>
          {Array.from({ length: DAYS }, (_, index) => {
            const date = addPeriod(start, 'day', index);
            const local = fromLocalDate(date);
            const count = days.get(date)?.length ?? 0;
            const active = date === day;
            const color = active ? p.onForest : p.ink;
            const label = `${format(local, 'EEEE, d MMMM yyyy')}${date === today ? ', today' : ''}, ${count} ${count === 1 ? 'log' : 'logs'}`;
            return (
              <Pressable key={date} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: active }} aria-pressed={active}
                onPress={() => onChange(date)}
                style={({ pressed }) => [styles.day, active && { backgroundColor: p.forest }, pressed && styles.pressed]}>
                <T kind="meta" color={active ? color : p.muted} numberOfLines={1}>{format(local, 'EEEEEE')}</T>
                <T kind="bodyStrong" color={color}>{format(local, 'd')}</T>
                <View aria-hidden style={[styles.dot, count > 0 && { backgroundColor: active ? color : p.forest }]} />
              </Pressable>
            );
          })}
        </View>
      </Card>

      <Card style={styles.timeline}>
        <Row>
          <View style={styles.dateCopy} accessibilityLiveRegion="polite" aria-live="polite">
            <T kind="h3" accessibilityRole="header">{dayLabel}</T>
            {entries.length > 0 && <T kind="meta">{mainCount} main · {entries.length - mainCount} side</T>}
          </View>
          {day !== today && <Button compact kind="ghost" title="Today" accessibilityLabel="Jump to today in history" onPress={() => onChange(today)} />}
        </Row>
        {entries.length ? (
          <View>
            {entries.map((entry, index) => <TimelineEntry key={entry.id} entry={entry} last={index === entries.length - 1} />)}
          </View>
        ) : (
          <T kind="muted">No quests logged on this day.</T>
        )}
      </Card>

      {calendarOpen && (
        <DatePickerDialog title="Choose history date" today={today} selected={day} minDate={first} maxDate={today}
          onClose={() => setCalendarOpen(false)}
          onSelect={(date) => {
            onChange(date);
            setCalendarOpen(false);
          }}
        />
      )}
    </View>
  );
}

function TimelineEntry({ entry, last }: { entry: QuestLog; last: boolean }) {
  const p = usePalette();
  const { task } = entry;
  const goalTitle = useStore((s) => s.snapshot.goals.find((goal) => goal.id === task.goalId)?.title);
  return (
    <View style={styles.log}>
      <View aria-hidden style={styles.mark}>
        {!last && <View style={[styles.connector, { backgroundColor: p.track }]} />}
        <QuestMark task={task} size={MARK_SIZE} />
      </View>
      <View style={styles.flex}>
        <T kind="bodyStrong">{task.title}</T>
        {task.taskType === 'main' && <T kind="meta">{goalTitle ?? 'No linked goal'}</T>}
      </View>
      <T kind="meta" style={styles.time}>{entry.completedAt ? format(entry.completedAt, 'HH:mm') : '—'}</T>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.md },
  weekCard: { padding: space.sm, gap: space.xs },
  week: { flexDirection: 'row', gap: 2 },
  day: { flex: 1, minHeight: TOUCH + 8, alignItems: 'center', justifyContent: 'center', gap: 1, borderRadius: radius.sm },
  dot: { width: 4, height: 4, borderRadius: 2 },
  pressed: { opacity: 0.78 },
  dateCopy: { flex: 1, gap: 2 },
  flex: { flex: 1 },
  timeline: { paddingHorizontal: space.lg, paddingVertical: space.md },
  log: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingVertical: space.sm },
  time: { flexShrink: 0, marginTop: 2, fontVariant: ['tabular-nums'], textAlign: 'right' },
  mark: { width: MARK_SIZE, alignSelf: 'stretch', alignItems: 'center', marginTop: 2 },
  connector: { position: 'absolute', top: MARK_SIZE / 2, bottom: -(2 * space.sm + 2 + MARK_SIZE / 2), width: 1 },
});
