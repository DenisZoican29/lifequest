/**
 * Sleep mode: a quest you can't do for a while (the gym during a holiday) is put to sleep and
 * later woken up. While asleep it is never due, overdue or counted in any plan. Its sleep dates are
 * kept, so the days slept stay out of goal status, charts and streaks after it wakes up too.
 */
import type { LocalDate, SleepSpan, TaskDefinition } from './types';

type Sleeper = Pick<TaskDefinition, 'naps'>;

const current = (task: Sleeper): SleepSpan | undefined => task.naps?.find((n) => !n.until);

/** The day the quest was put to sleep, or undefined when it is awake. */
export const sleepingSince = (task: Sleeper): LocalDate | undefined => current(task)?.from;

export const isAsleep = (task: Sleeper): boolean => !!current(task);

/** Not archived and not asleep: shown, due and counted as usual. */
export const isAwake = (task: Pick<TaskDefinition, 'active' | 'naps'>): boolean => task.active && !isAsleep(task);

/** Whether the quest slept on any day from `start` to `end` (inclusive). The wake-up day is awake. */
export const sleptDuring = (task: Sleeper, start: LocalDate, end: LocalDate): boolean =>
  !!task.naps?.some((n) => n.from <= end && (!n.until || n.until > start));

/** The sleep history once the quest wakes on `today`. Sleeping and waking on the same day leaves no trace. */
export function endSleep(task: Sleeper, today: LocalDate): SleepSpan[] | undefined {
  const naps = (task.naps ?? []).map((n) => (n.until ? n : { ...n, until: today })).filter((n) => n.until! > n.from);
  return naps.length ? naps : undefined;
}
