import { describe, expect, it } from 'vitest';

import {
  archiveTask, completeOccurrence, createGoal, createTask, restoreTask, shiftDays, skipOccurrence, sleepTask, snoozeOccurrence, wakeTask, type TaskInput,
} from '../src/domain/commands';
import { coinBalance } from '../src/domain/economy';
import { goalInsights } from '../src/domain/goal-insights';
import { companionMood, goalProgress, questBoard, questLibrary, sideQuestWarning, todayProgress } from '../src/domain/selectors';
import { isAsleep } from '../src/domain/sleep';
import type { RecurrenceRule } from '../src/domain/types';
import { world } from './helpers';

// The test clock starts on Monday 16 Nov 2026.
type W = ReturnType<typeof world>;
const weekly3: RecurrenceRule = { frequency: 'week', interval: 1, anchorPolicy: 'calendar', timesPerPeriod: 3 };
const daily: RecurrenceRule = { frequency: 'day', interval: 1, anchorPolicy: 'calendar' };

function quest(w: W, title: string, extra: Partial<TaskInput> = {}) {
  w.run((s, c) => createTask(s, c, { title, description: '', taskType: 'main', rewardCoins: 5, dueAt: c.today(), ...extra }));
  return w.s.tasks.find((t) => t.title === title)!.id;
}
function goal(w: W) {
  w.run((s, c) => createGoal(s, c, { title: 'Get in better shape', description: '', deadline: '' }));
  return w.s.goals[0].id;
}
const task = (w: W, id: string) => w.s.tasks.find((t) => t.id === id)!;
const openOf = (w: W, id: string) => w.s.occurrences.find((o) => o.taskDefinitionId === id && o.status === 'open')!;
const log = (w: W, id: string, times = 1) => {
  for (let i = 0; i < times; i++) w.run((s, c) => completeOccurrence(s, c, openOf(w, id).id));
};
const next = (w: W, days: number) => w.run((s, c) => shiftDays(s, c, days));
const sleep = (w: W, id: string) => w.run((s, c) => sleepTask(s, c, id));
const wake = (w: W, id: string) => w.run((s, c) => wakeTask(s, c, id));
const insights = (w: W, id: string) => goalInsights(w.s, w.s.goals.find((g) => g.id === id)!, w.clock.today());

describe('sleeping quests in lists', () => {
  it('leave Today and get their own section in the library', () => {
    const w = world();
    const gym = quest(w, 'Gym', { recurrence: weekly3 });
    quest(w, 'Read');
    sleep(w, gym);
    next(w, 20);
    const board = questBoard(w.s, w.clock.today(), 'today');
    expect([...board.overdue, ...board.todo, ...board.upcoming].map((i) => i.task.title)).toEqual(['Read']);
    expect(todayProgress(w.s, w.clock.today(), 'main')).toMatchObject({ total: 1, left: 1 });
    const lib = questLibrary(w.s, w.clock.today());
    expect(lib.sleeping.map((i) => i.task.title)).toEqual(['Gym']);
    expect(lib.active.map((i) => i.task.title)).toEqual(['Read']);
  });

  it('a sleeping side quest is never overdue and gives no warning', () => {
    const w = world();
    const oven = quest(w, 'Clean the oven', { taskType: 'side' });
    sleep(w, oven);
    next(w, 5);
    const today = w.clock.today();
    expect(sideQuestWarning(w.s, today)).toEqual({ level: undefined, overdue: 0, soon: 0 });
    const row = questLibrary(w.s, today).sleeping[0];
    expect([row.overdue, row.warning]).toEqual([false, undefined]);
    expect(companionMood([todayProgress(w.s, today, 'main'), todayProgress(w.s, today, 'side')])).toBe('sleepy');
  });
});

describe('sleeping quests in goal stats', () => {
  it('a holiday costs nothing, during or after it', () => {
    const w = world();
    const g = goal(w);
    const gym = quest(w, 'Gym', { goalId: g, recurrence: weekly3 });
    log(w, gym, 3);
    next(w, 9); // Wednesday of week 2, nothing done
    sleep(w, gym);
    next(w, 14); // Wednesday of week 4
    expect(insights(w, g)).toMatchObject({ health: 'sleeping', consistency: null, totalDone: 3, streak: 1 });
    wake(w, gym);
    next(w, 5); // Monday of week 5: weeks 2 to 4 had sleep in them
    expect(insights(w, g)).toMatchObject({ health: 'on-track', consistency: 1, streak: 1 });
    next(w, 7); // week 5 was a normal week and nothing was done
    const i = insights(w, g);
    expect(i.quests[0]).toMatchObject({ kept: 0, planned: 3 }); // week 1 has left the 4-week window
    expect(i.streak).toBe(0);
  });

  it('only the sleeping quest is left out; earlier misses stop counting while it sleeps', () => {
    const w = world();
    const g = goal(w);
    const gym = quest(w, 'Gym', { goalId: g, recurrence: weekly3 });
    const walk = quest(w, 'Walk', { goalId: g, recurrence: daily });
    for (let d = 0; d < 7; d++) {
      log(w, walk);
      next(w, 1);
    }
    expect(insights(w, g).consistency).toBe(0.5);
    sleep(w, gym);
    expect(insights(w, g)).toMatchObject({ health: 'on-track', consistency: 1 });
  });

  it('a daily quest skips only the days slept', () => {
    const w = world();
    const g = goal(w);
    const walk = quest(w, 'Walk', { goalId: g, recurrence: daily });
    log(w, walk);
    next(w, 1); // 17 Nov
    sleep(w, walk);
    next(w, 10);
    wake(w, walk); // 27 Nov: awake again, not done
    next(w, 1);
    expect(insights(w, g).quests[0]).toMatchObject({ kept: 1, planned: 2 });
  });

  it('a week kept despite some sleep still counts', () => {
    const w = world();
    const g = goal(w);
    const gym = quest(w, 'Gym', { goalId: g, recurrence: weekly3 });
    log(w, gym, 3);
    sleep(w, gym);
    next(w, 1);
    wake(w, gym);
    expect(insights(w, g)).toMatchObject({ consistency: 1, streak: 1 });
  });

  it('an unfinished one-off leaves the goal progress while it sleeps', () => {
    const w = world();
    const g = goal(w);
    const cv = quest(w, 'Update CV', { goalId: g });
    sleep(w, cv);
    next(w, 3);
    expect(goalProgress(w.s, g)).toMatchObject({ done: 0, total: 0 });
    expect(insights(w, g).weeks.every((x) => x.ratio === null)).toBe(true);
    wake(w, cv);
    expect(goalProgress(w.s, g).total).toBe(1);
    expect(insights(w, g).consistency).toBeNull(); // due today, not missed
  });
});

describe('waking up', () => {
  it('a passed due date moves to today, a future one stays', () => {
    const w = world();
    const a = quest(w, 'Passport', { taskType: 'side', dueAt: '2026-11-18' });
    const b = quest(w, 'Tyres', { taskType: 'side', dueAt: '2026-12-20' });
    sleep(w, a);
    sleep(w, b);
    next(w, 10);
    wake(w, a);
    wake(w, b);
    expect(openOf(w, a).scheduledFor).toBe('2026-11-26');
    expect(task(w, a).dueAt).toBe('2026-11-26');
    expect(openOf(w, b).scheduledFor).toBe('2026-12-20');
  });

  it('a fixed schedule continues on its own days', () => {
    const w = world();
    const id = quest(w, 'Class', { recurrence: { frequency: 'week', interval: 1, anchorPolicy: 'calendar' } }); // Mondays
    sleep(w, id);
    next(w, 9); // Wednesday
    wake(w, id);
    expect(openOf(w, id).scheduledFor).toBe('2026-11-30');
  });

  it('a times-per-week quest woken at the weekend is not behind', () => {
    const w = world();
    const gym = quest(w, 'Gym', { recurrence: weekly3 });
    sleep(w, gym);
    next(w, 12); // Saturday of week 2
    wake(w, gym);
    expect(questBoard(w.s, w.clock.today(), 'today').todo[0].quota).toMatchObject({ done: 0, behind: false });
  });

  it('a date range that ended gets back the days it had left; one still running keeps its end', () => {
    const w = world();
    const window = { start: '2026-11-16', end: '2026-11-25', times: 4 };
    const a = quest(w, 'Swim', { window });
    const b = quest(w, 'Run', { window });
    log(w, a);
    next(w, 4); // 20 Nov: 6 days left, counting today
    sleep(w, a);
    sleep(w, b);
    next(w, 1);
    wake(w, b);
    expect(task(w, b).window!.end).toBe('2026-11-25');
    next(w, 9); // 30 Nov
    wake(w, a);
    expect(task(w, a).window).toEqual({ start: '2026-11-16', end: '2026-12-05', times: 4 });
    log(w, a, 3);
    expect(questLibrary(w.s, w.clock.today()).completed.map((i) => i.task.title)).toEqual(['Swim']);
  });

  it('sleeping and waking on the same day changes nothing', () => {
    const w = world();
    const gym = quest(w, 'Gym', { recurrence: weekly3 });
    const before = openOf(w, gym);
    sleep(w, gym);
    wake(w, gym);
    expect(task(w, gym).naps).toBeUndefined();
    expect(openOf(w, gym)).toEqual(before);
  });
});

describe('sleep rules', () => {
  it('a sleeping quest cannot be completed, skipped or moved, and pays nothing', () => {
    const w = world();
    const gym = quest(w, 'Gym', { recurrence: weekly3 });
    sleep(w, gym);
    const o = openOf(w, gym).id;
    expect(() => completeOccurrence(w.s, w.clock, o)).toThrow('Wake it up first');
    expect(() => skipOccurrence(w.s, w.clock, o)).toThrow('Wake it up first');
    expect(() => snoozeOccurrence(w.s, w.clock, o, 2)).toThrow('Wake it up first');
    expect(coinBalance(w.s.wallet)).toBe(0);
  });

  it('only awake, unfinished quests can sleep, and only sleeping ones can wake', () => {
    const w = world();
    const once = quest(w, 'Send an email');
    expect(() => wakeTask(w.s, w.clock, once)).toThrow('already awake');
    log(w, once);
    expect(() => sleepTask(w.s, w.clock, once)).toThrow('Only active quests');
    const gym = quest(w, 'Gym', { recurrence: weekly3 });
    sleep(w, gym);
    expect(() => sleepTask(w.s, w.clock, gym)).toThrow('already sleeping');
  });

  it('restoring a quest that was archived asleep brings it back awake', () => {
    const w = world();
    const gym = quest(w, 'Gym', { recurrence: weekly3 });
    sleep(w, gym);
    w.run((s, c) => archiveTask(s, c, gym));
    next(w, 3);
    w.run((s, c) => restoreTask(s, c, gym));
    expect(isAsleep(task(w, gym))).toBe(false);
  });
});
