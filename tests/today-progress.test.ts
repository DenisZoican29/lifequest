import { describe, expect, it } from 'vitest';

import { completeOccurrence, createTask, shiftDays, type TaskInput } from '../src/domain/commands';
import { addPeriod } from '../src/domain/dates';
import { companionMood, todayProgress } from '../src/domain/selectors';
import type { RecurrenceRule, TaskType } from '../src/domain/types';
import { world } from './helpers';

// Addendum A4 §2, Today progress ring. The test clock starts on Monday 16 Nov 2026.
type W = ReturnType<typeof world>;
const DAILY: RecurrenceRule = { frequency: 'day', interval: 1, anchorPolicy: 'completion' };

function quest(w: W, title: string, taskType: TaskType = 'main', extra: Partial<TaskInput> = {}) {
  w.run((s, c) => createTask(s, c, { title, description: '', taskType, rewardCoins: 5, dueAt: c.today(), ...extra }));
  return w.s.tasks.find((t) => t.title === title)!.id;
}
const log = (w: W, id: string) =>
  w.run((s, c) => completeOccurrence(s, c, s.occurrences.find((o) => o.taskDefinitionId === id && o.status === 'open')!.id));
const ring = (w: W, type: TaskType = 'main') => todayProgress(w.s, w.clock.today(), type);

describe('today progress ring', () => {
  it('counts distinct quests: zero, partial, full', () => {
    const w = world();
    const a = quest(w, 'Eat breakfast', 'main', { recurrence: DAILY });
    const b = quest(w, 'Study 30 minutes');
    quest(w, 'Walk 30 minutes', 'main', { recurrence: DAILY });
    expect(ring(w)).toMatchObject({ logged: 0, total: 3, left: 3 });
    log(w, a);
    expect(ring(w)).toMatchObject({ logged: 1, total: 3, left: 2 });
    log(w, b);
    expect(ring(w).logged).toBe(2);
  });

  it('the first log of a quota quest advances the ring once; more logs do not', () => {
    const w = world();
    const water = quest(w, 'Drink water', 'main', { recurrence: { frequency: 'day', interval: 1, anchorPolicy: 'calendar', timesPerPeriod: 3 } });
    quest(w, 'Read 20 minutes', 'main', { recurrence: DAILY });
    log(w, water);
    expect(ring(w)).toMatchObject({ logged: 1, total: 2, left: 1 });
    log(w, water);
    log(w, water); // target met: it leaves the list but stays counted
    expect(ring(w)).toMatchObject({ logged: 1, total: 2, left: 1 });
  });

  it('counts only the selected tab type, and ignores quests due later', () => {
    const w = world();
    quest(w, 'Study 30 minutes');
    const oven = quest(w, 'Clean the oven', 'side');
    quest(w, 'Renew passport', 'side', { dueAt: addPeriod(w.clock.today(), 'day', 10) });
    log(w, oven);
    expect(ring(w, 'main')).toMatchObject({ logged: 0, total: 1, left: 1 });
    expect(ring(w, 'side')).toMatchObject({ logged: 1, total: 1, left: 0 });
  });

  it('overdue quests count as available; a new day starts from zero', () => {
    const w = world();
    quest(w, 'Pay the bill', 'side');
    const daily = quest(w, 'Water plants', 'side', { recurrence: DAILY });
    log(w, daily);
    w.run((s, c) => shiftDays(s, c, 1));
    expect(ring(w, 'side')).toMatchObject({ logged: 0, total: 2, left: 2 });
  });

  it('a quest logged early today counts even though it was due later', () => {
    const w = world();
    const early = quest(w, 'Book a dentist', 'main', { dueAt: addPeriod(w.clock.today(), 'day', 5) });
    expect(ring(w).total).toBe(0);
    log(w, early);
    expect(ring(w)).toMatchObject({ logged: 1, total: 1, left: 0 });
  });
});

// Addendum A7: the ring counts every quest open today, so the day only reads as done when it is;
// Sprig is concerned only when something has actually slipped.
const WEEKLY_3: RecurrenceRule = { frequency: 'week', interval: 1, anchorPolicy: 'calendar', timesPerPeriod: 3 };
const mood = (w: W) => companionMood([ring(w, 'main'), ring(w, 'side')]);
const days = (w: W, n: number) => w.run((s, c) => shiftDays(s, c, n));

describe('Today ring and companion (A7)', () => {
  it('3 quests at 3 times a week, nothing done on Monday: 3 to go, none due yet, Sprig is happy, not concerned', () => {
    const w = world();
    for (const t of ['Gym', 'Read', 'Practise piano']) quest(w, t, 'main', { recurrence: WEEKLY_3 });
    expect(ring(w)).toEqual({ logged: 0, total: 3, left: 3, more: 0, due: 0, slipped: false });
    expect(mood(w)).toBe('happy');
  });

  it('the day only counts as done when every open quest is logged', () => {
    const w = world();
    const gym = quest(w, 'Gym', 'main', { recurrence: WEEKLY_3 });
    const read = quest(w, 'Read', 'main', { recurrence: WEEKLY_3 });
    log(w, gym);
    expect(ring(w)).toMatchObject({ logged: 1, total: 2, left: 1 });
    expect(mood(w)).toBe('happy');
    log(w, read);
    expect(ring(w)).toMatchObject({ logged: 2, total: 2, left: 0 });
    expect(mood(w)).toBe('cheer');
  });

  it('a quest logged today that is short of its target is not reported as finished', () => {
    const w = world();
    const gym = quest(w, 'Gym', 'main', { recurrence: WEEKLY_3 });
    const walk = quest(w, 'Walk', 'main', { recurrence: DAILY });
    log(w, walk);
    log(w, gym);
    expect(ring(w)).toMatchObject({ left: 0, more: 1 }); // 1 of 3 this week
    log(w, gym);
    log(w, gym);
    expect(ring(w)).toMatchObject({ left: 0, more: 0 }); // target met
  });

  it('a weekly quest is due on the day skipping it would put it behind', () => {
    const w = world();
    quest(w, 'Gym', 'main', { recurrence: WEEKLY_3 });
    expect(ring(w)).toMatchObject({ left: 1, due: 0 });
    days(w, 4); // Friday: 3 left, 3 days left
    expect(ring(w)).toMatchObject({ left: 1, due: 1, slipped: false });
    expect(mood(w)).toBe('happy');
  });

  it('a weekly quest that can no longer be met at one a day has slipped: concerned until you log', () => {
    const w = world();
    const gym = quest(w, 'Gym', 'main', { recurrence: WEEKLY_3 });
    days(w, 5); // Saturday: 3 left, 2 days left
    expect(ring(w)).toMatchObject({ left: 1, slipped: true });
    expect(mood(w)).toBe('concerned');
    log(w, gym);
    expect(mood(w)).toBe('cheer');
  });

  it('daily quests not done yet keep Sprig happy', () => {
    const w = world();
    const walk = quest(w, 'Walk', 'main', { recurrence: DAILY });
    expect(ring(w)).toMatchObject({ total: 1, left: 1, due: 1, slipped: false });
    expect(mood(w)).toBe('happy');
    log(w, walk);
    expect(mood(w)).toBe('cheer');
  });

  it('a quest with no due date still counts as something to do, but is never due', () => {
    const w = world();
    quest(w, 'Sort old photos', 'main', { noDueDate: true });
    expect(ring(w)).toMatchObject({ total: 1, left: 1, due: 0 });
    expect(mood(w)).toBe('happy');
  });

  it('an overdue side quest makes Sprig concerned on Today until something is logged', () => {
    const w = world();
    quest(w, 'Pay the bill', 'side');
    const walk = quest(w, 'Walk', 'main', { recurrence: DAILY });
    days(w, 1);
    expect(ring(w, 'side')).toMatchObject({ slipped: true });
    expect(mood(w)).toBe('concerned');
    log(w, walk);
    expect(mood(w)).toBe('happy'); // catching up: the bill is still open
  });

  it('nothing to do today is sleepy', () => {
    const w = world();
    expect(mood(w)).toBe('sleepy');
    const gym = quest(w, 'Gym', 'main', { recurrence: { ...WEEKLY_3, timesPerPeriod: 1 } });
    log(w, gym);
    days(w, 1); // target met for the week: nothing left to do
    expect(ring(w)).toMatchObject({ total: 0, left: 0 });
    expect(mood(w)).toBe('sleepy');
  });
});
