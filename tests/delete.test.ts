import { describe, expect, it } from 'vitest';

import { addMilestone, completeOccurrence, createGoal, createTask, deleteGoal, deleteTask } from '../src/domain/commands';
import { coinBalance } from '../src/domain/economy';
import { questLibrary, questsCompleted } from '../src/domain/selectors';
import { world } from './helpers';

type W = ReturnType<typeof world>;

function quest(w: W, title: string, goalId?: string) {
  w.run((s, c) => createTask(s, c, { title, description: '', taskType: 'main', goalId, rewardCoins: 10, dueAt: c.today(), recurrence: { frequency: 'day', interval: 1, anchorPolicy: 'completion' } }));
  return w.s.tasks.find((t) => t.title === title)!.id;
}
const log = (w: W, id: string) =>
  w.run((s, c) => completeOccurrence(s, c, s.occurrences.find((o) => o.taskDefinitionId === id && o.status === 'open')!.id));

describe('deleting', () => {
  it('a deleted quest disappears from the library and history, but earned coins stay', () => {
    const w = world();
    const id = quest(w, 'Read 20 minutes');
    log(w, id);
    expect(coinBalance(w.s.wallet)).toBe(10);
    w.run((s, c) => deleteTask(s, c, id));
    expect(w.s.tasks).toEqual([]);
    const lib = questLibrary(w.s, w.clock.today());
    expect([...lib.active, ...lib.completed, ...lib.archived]).toEqual([]);
    expect(questsCompleted(w.s, w.clock.today())).toEqual([]);
    expect(w.s.occurrences.some((o) => o.status === 'open')).toBe(false);
    expect(coinBalance(w.s.wallet)).toBe(10);
  });

  it('a deleted goal keeps its linked quests, without a goal, and drops its milestones', () => {
    const w = world();
    w.run((s, c) => createGoal(s, c, { title: 'Get a new job', description: '', deadline: '' }));
    const goalId = w.s.goals[0].id;
    const a = quest(w, 'Update CV', goalId);
    w.run((s, c) => addMilestone(s, c, goalId, 'Send 10 applications'));
    w.run((s, c) => deleteGoal(s, c, goalId));
    expect(w.s.goals).toEqual([]);
    expect(w.s.milestones).toEqual([]);
    const task = w.s.tasks.find((t) => t.id === a)!;
    expect(task.goalId).toBeUndefined();
    expect(questLibrary(w.s, w.clock.today()).active.map((i) => i.task.title)).toEqual(['Update CV']);
  });
});
