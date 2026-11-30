import { describe, expect, it } from 'vitest';

import { createTask } from '../src/domain/commands';
import { questHistory } from '../src/domain/quest-history';
import type { TaskOccurrence, TaskType } from '../src/domain/types';
import { world } from './helpers';

const timestamp = (hour: number) => new Date(2026, 10, 16, hour).toISOString();

function task(title: string, taskType: TaskType) {
  const w = world();
  w.run((s, c) => createTask(s, c, { title, taskType, description: '', rewardCoins: 0, dueAt: '2026-11-20' }));
  return w.s.tasks[0];
}

function occurrence(taskDefinitionId: string, id: string, fields: Partial<TaskOccurrence> = {}): TaskOccurrence {
  return { id, taskDefinitionId, scheduledFor: '2026-11-20', status: 'completed', completedOn: '2026-11-15', ...fields };
}

describe('quest history timeline', () => {
  it('uses the recorded day and orders all main and side logs by completion time', () => {
    const main = task('Strength training', 'main');
    const side = task('Send an email', 'side');
    const history = questHistory({
      tasks: [main, side],
      occurrences: [
        occurrence(main.id, 'evening', { completedAt: timestamp(19) }),
        occurrence(side.id, 'afternoon', { completedAt: timestamp(14) }),
        occurrence(main.id, 'morning', { completedAt: timestamp(8) }),
        occurrence(main.id, 'open', { status: 'open' }),
      ],
    });
    expect(history.firstDay).toBe('2026-11-15');
    expect(history.days.get('2026-11-15')?.map((entry) => [entry.id, entry.task.taskType])).toEqual([
      ['morning', 'main'],
      ['afternoon', 'side'],
      ['evening', 'main'],
    ]);
    expect(history.days.has('2026-11-16')).toBe(false);
    expect(history.days.has('2026-11-20')).toBe(false);
  });

  it('handles older log formats and excludes deleted quests retained by the coin ledger', () => {
    const main = { ...task('Read 20 minutes', 'main'), active: false };
    const history = questHistory({
      tasks: [main],
      occurrences: [
        occurrence(main.id, 'unknown-time'),
        occurrence(main.id, 'known-time', { completedAt: timestamp(9) }),
        occurrence(main.id, 'legacy', { completedOn: undefined, completedAt: timestamp(7) }),
        occurrence(main.id, 'missing', { completedOn: undefined }),
        occurrence('deleted', 'ledger-only', { completedOn: '2026-11-01' }),
      ],
    });
    expect(history.firstDay).toBe('2026-11-15');
    expect(history.days.get('2026-11-15')?.map(({ id }) => id)).toEqual(['known-time', 'unknown-time']);
    expect(history.days.get('2026-11-16')?.map(({ id }) => id)).toEqual(['legacy']);
    expect(history.days.size).toBe(2);
  });
});
