import { format } from 'date-fns';

import { UNDO_MS } from '../domain/commands';
import { addPeriod, fromLocalDate, toLocalDate } from '../domain/dates';
import { weekBounds } from '../domain/selectors';
import type { LocalDate, Snapshot } from '../domain/types';
import type { ActivityEvent, Sharing } from './api';

/** The viewer's local date of a shared event. */
export const localDateOf = (iso: string): LocalDate => toLocalDate(new Date(iso));

/** "finished a main quest", "reached a goal": what the row and Sprig say. */
export function actionText(e: Pick<ActivityEvent, 'kind' | 'questType'>): string {
  if (e.kind === 'milestone') return 'reached a goal';
  return e.questType ? `finished a ${e.questType} quest` : 'finished a quest';
}

export interface FeedDay {
  date: LocalDate;
  /** "Today", "Yesterday", "Monday 30 Nov". */
  label: string;
  events: ActivityEvent[];
}

/**
 * The feed for a filter (spec: Feed order and filters): Today follows the viewer's local date;
 * This week runs Monday to Sunday with today first and earlier days below, newest first in each.
 */
export function feedDays(events: ActivityEvent[], today: LocalDate, range: 'today' | 'week'): FeedDay[] {
  const { start } = weekBounds(today);
  const yesterday = addPeriod(today, 'day', -1);
  const days = new Map<LocalDate, ActivityEvent[]>();
  for (const e of events) {
    const d = localDateOf(e.occurredAt);
    if (d > today || (range === 'today' ? d !== today : d < start)) continue;
    days.set(d, [...(days.get(d) ?? []), e]);
  }
  return [...days.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, list]) => ({
      date,
      label: date === today ? 'Today' : date === yesterday ? 'Yesterday' : format(fromLocalDate(date), 'EEEE d MMM'),
      events: [...list].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)),
    }));
}

/** Monday 00:00 of the viewer's week, as the feed's starting point. */
export function weekStartIso(today: LocalDate): string {
  return fromLocalDate(weekBounds(today).start).toISOString();
}

/**
 * Sprig's note on Today (spec: Sprig's bubble): the newest shared event from today, with a short
 * message that leaves titles out. None when nothing was shared today.
 */
export function sprigNote(events: ActivityEvent[], today: LocalDate): { eventId: string; text: string } | undefined {
  const latest = events
    .filter((e) => localDateOf(e.occurredAt) === today)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0];
  if (!latest) return undefined;
  const what = latest.kind === 'milestone' ? 'reached a goal' : 'finished a quest';
  return { eventId: latest.id, text: `${latest.person.displayName} ${what} today!` };
}

/** Something this account did that may be shared, before its ID is hashed. */
export interface ShareCandidate {
  /** Private source key ("quest:<occurrence id>"); only its hash leaves the device. */
  key: string;
  kind: 'quest' | 'milestone';
  questType?: 'main' | 'side';
  title?: string;
  occurredAt: string;
}

/** Shared events older than this are not sent (the feed shows at most a week). */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** A completion waits this long before friends see it, because it can still be undone. */
export const SHARE_DELAY_MS = UNDO_MS + 1000;

/**
 * What this device should share now (spec: Sharing choices): quest completions and goals marked
 * completed after the matching sharing type was turned on, within the last week. Titles only when
 * the person chose to share them. The server checks the same rules again.
 */
export function shareCandidates(s: Snapshot, sharing: Sharing, now: Date): ShareCandidate[] {
  const out: ShareCandidate[] = [];
  const oldest = new Date(now.getTime() - MAX_AGE_MS).toISOString();
  if (sharing.completions && sharing.completionsSince) {
    const since = sharing.completionsSince > oldest ? sharing.completionsSince : oldest;
    const tasks = new Map(s.tasks.map((t) => [t.id, t]));
    for (const o of s.occurrences) {
      if (o.status !== 'completed' || !o.completedAt || o.completedAt < since) continue;
      const age = now.getTime() - Date.parse(o.completedAt);
      if (age >= 0 && age < SHARE_DELAY_MS) continue;
      const task = tasks.get(o.taskDefinitionId);
      if (!task) continue;
      out.push({
        key: `quest:${o.id}`,
        kind: 'quest',
        questType: task.taskType,
        ...(sharing.titles ? { title: task.title } : {}),
        occurredAt: o.completedAt,
      });
    }
  }
  if (sharing.milestones && sharing.milestonesSince) {
    const since = sharing.milestonesSince > oldest ? sharing.milestonesSince : oldest;
    for (const g of s.goals) {
      if (g.status === 'completed' && g.updatedAt >= since) out.push({ key: `goal:${g.id}`, kind: 'milestone', occurredAt: g.updatedAt });
    }
  }
  return out;
}
