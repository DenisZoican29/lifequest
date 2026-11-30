import { isLocalDate, toLocalDate } from './dates';
import type { LocalDate, Snapshot, TaskDefinition } from './types';

export interface QuestLog {
  id: string;
  task: TaskDefinition;
  completedAt?: Date;
}

/** One entry per completion, grouped by its recorded local day. */
export function questHistory(snapshot: Pick<Snapshot, 'tasks' | 'occurrences'>) {
  const tasks = new Map(snapshot.tasks.map((task) => [task.id, task]));
  const days = new Map<LocalDate, QuestLog[]>();
  let firstDay: LocalDate | undefined;

  for (const occurrence of snapshot.occurrences) {
    if (occurrence.status !== 'completed') continue;
    // Deleted quests can retain a completion for the coin ledger.
    const task = tasks.get(occurrence.taskDefinitionId);
    if (!task) continue;

    const timestamp = occurrence.completedAt ? new Date(occurrence.completedAt) : undefined;
    const completedAt = timestamp && Number.isFinite(timestamp.getTime()) ? timestamp : undefined;
    const day = occurrence.completedOn && isLocalDate(occurrence.completedOn)
      ? occurrence.completedOn
      : completedAt && toLocalDate(completedAt);
    if (!day) continue;

    let entries = days.get(day);
    if (!entries) {
      entries = [];
      days.set(day, entries);
      if (!firstDay || day < firstDay) firstDay = day;
    }
    entries.push({ id: occurrence.id, task, completedAt });
  }

  for (const entries of days.values()) {
    const time = (entry: QuestLog) => entry.completedAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
    entries.sort((a, b) => time(a) - time(b) || a.id.localeCompare(b.id));
  }
  return { days, firstDay };
}
