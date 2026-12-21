import { describe, expect, it } from 'vitest';

import { createGoal, createTask, DomainError, setBaseAllowance, setOffers, type TaskInput } from '../src/domain/commands';
import { addPeriod } from '../src/domain/dates';
import type { ChangeSet, Snapshot } from '../src/domain/types';
import { world } from './helpers';

const w = world();
const today = w.clock.today();
const yesterday = addPeriod(today, 'day', -1);

/** Which form field the command blames. */
function fieldOf(command: (s: Snapshot) => ChangeSet): string | undefined {
  try {
    command(w.s);
  } catch (e) {
    if (e instanceof DomainError) return e.field;
    throw e;
  }
  throw new Error('expected an error');
}
const task = (extra: Partial<TaskInput>) => fieldOf((s) =>
  createTask(s, w.clock, { title: 'Read', description: '', taskType: 'main', rewardCoins: 5, dueAt: today, ...extra }));
const goal = (extra: object) => fieldOf((s) => createGoal(s, w.clock, { title: 'Get fit', description: '', deadline: '', ...extra }));

describe('form errors name their field', () => {
  it('quest: title and end date, the title first', () => {
    expect(task({ title: '  ' })).toBe('title');
    expect(task({ title: 'x'.repeat(201) })).toBe('title');
    expect(task({ window: { start: today, end: '', times: 1 } })).toBe('end');
    expect(task({ window: { start: today, end: yesterday, times: 1 } })).toBe('end');
    expect(task({ window: { start: yesterday, end: yesterday, times: 1 } })).toBe('end');
    expect(task({ title: '', window: { start: today, end: '', times: 1 } })).toBe('title');
  });

  it('goal: name and deadline, the name first', () => {
    expect(goal({ title: '' })).toBe('title');
    expect(goal({ deadline: yesterday })).toBe('deadline');
    expect(goal({ title: '', deadline: yesterday })).toBe('title');
  });

  it('settings: the allowance and the exact price field', () => {
    expect(fieldOf((s) => setBaseAllowance(s, w.clock, 2000))).toBe('minutes');
    const [first, second] = w.s.settings.offers;
    expect(fieldOf((s) => setOffers(s, w.clock, [first, { ...second, minutes: 0 }]))).toBe(`${second.id}.minutes`);
    expect(fieldOf((s) => setOffers(s, w.clock, [{ ...first, coins: -1 }, second]))).toBe(`${first.id}.coins`);
  });
});
