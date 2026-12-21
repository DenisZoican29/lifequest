import { describe, expect, it } from 'vitest';

import { completeOccurrence, createTask, shiftDays } from '../src/domain/commands';
import { closeNudge, signInNudgeDue, type NudgeRest } from '../src/domain/sign-in-nudge';
import { world } from './helpers';

type W = ReturnType<typeof world>;

// The test clock starts on 16 Nov 2026.
function withDailyQuest() {
  const w = world();
  w.run((s, c) => createTask(s, c, {
    title: 'Read', description: '', taskType: 'main', rewardCoins: 5, dueAt: c.today(),
    recurrence: { frequency: 'day', interval: 1, anchorPolicy: 'completion' },
  }));
  return w;
}
const finish = (w: W) => w.run((s, c) => completeOccurrence(s, c, s.occurrences.find((o) => o.status === 'open')!.id));
const nextDay = (w: W) => w.run((s, c) => shiftDays(s, c, 1));
const due = (w: W, rest?: NudgeRest) => signInNudgeDue(w.s, w.clock.today(), rest);

function afterDays(n: number) {
  const w = withDailyQuest();
  for (let i = 0; i < n; i++) {
    if (i) nextDay(w);
    finish(w);
  }
  return w;
}

describe('the sign-in card on Today (FR-S8)', () => {
  it('shows from the third day with a completed quest', () => {
    expect(due(withDailyQuest())).toBe(false);
    expect(due(afterDays(2))).toBe(false);
    expect(due(afterDays(3))).toBe(true);
  });

  it('counts days, not completions, and the days need not be in a row', () => {
    const w = withDailyQuest();
    w.run((s, c) => createTask(s, c, { title: 'A', description: '', taskType: 'side', rewardCoins: 5, dueAt: c.today() }));
    w.run((s, c) => createTask(s, c, { title: 'B', description: '', taskType: 'side', rewardCoins: 5, dueAt: c.today() }));
    finish(w); finish(w); finish(w);
    expect(new Set(w.s.occurrences.filter((o) => o.status === 'completed').map((o) => o.completedOn)).size).toBe(1);
    expect(due(w)).toBe(false);

    const gaps = withDailyQuest();
    finish(gaps); nextDay(gaps); nextDay(gaps); finish(gaps); nextDay(gaps); nextDay(gaps); nextDay(gaps); finish(gaps);
    expect(due(gaps)).toBe(true);
  });

  it('rests for 7 days the first time it is closed, then for 30', () => {
    const w = afterDays(3); // today is 18 Nov
    const first = closeNudge(undefined, '2026-11-18');
    expect(first).toEqual({ on: '2026-11-18', days: 7, closed: 1 });
    expect(due(w, first)).toBe(false);
    expect(due(w, { ...first, on: '2026-11-12' })).toBe(false); // 6 days ago
    expect(due(w, { ...first, on: '2026-11-11' })).toBe(true); // 7 days ago

    const second = closeNudge(first, '2026-11-18');
    expect(second).toEqual({ on: '2026-11-18', days: 30, closed: 2 });
    expect(due(w, { ...second, on: '2026-10-20' })).toBe(false); // 29 days ago
    expect(due(w, { ...second, on: '2026-10-19' })).toBe(true); // 30 days ago
    expect(closeNudge(second, '2026-12-18').days).toBe(30);
  });

  it('a close on a later simulated date still rests, but not for longer than the rest', () => {
    const w = afterDays(3);
    expect(due(w, closeNudge(undefined, '2026-11-24'))).toBe(false);
    expect(due(w, closeNudge(undefined, '2027-11-18'))).toBe(true);
  });
});
