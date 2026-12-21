import { describe, expect, it } from 'vitest';

import { completeOccurrence, createTask, shiftDays, skipOccurrence, snoozeOccurrence, type TaskInput } from '../src/domain/commands';
import type { RecurrenceRule } from '../src/domain/types';
import { world } from './helpers';

// A repeating quest pays once per turn. The test clock starts on Monday 16 Nov 2026.
type W = ReturnType<typeof world>;

const rule = (extra: Partial<RecurrenceRule> = {}): RecurrenceRule => ({ frequency: 'day', interval: 1, anchorPolicy: 'completion', ...extra });

function quest(w: W, recurrence: RecurrenceRule, extra: Partial<TaskInput> = {}) {
  w.run((s, c) => createTask(s, c, { title: 'Q', description: '', taskType: 'main', rewardCoins: 10, dueAt: c.today(), recurrence, ...extra }));
}
const open = (w: W) => w.s.occurrences.find((o) => o.status === 'open')!;
const done = (w: W) => w.run((s, c) => completeOccurrence(s, c, open(w).id));
const coins = (w: W) => w.s.wallet.reduce((sum, t) => sum + t.coinDelta, 0);
const DONE = /already done for now/;

describe('a repeating quest pays once per turn', () => {
  it.each(['completion', 'calendar'] as const)('daily (%s): once a day, then again the next day', (anchorPolicy) => {
    const w = world();
    quest(w, rule({ anchorPolicy }));
    done(w);
    expect(() => done(w)).toThrow(DONE);
    expect(coins(w)).toBe(10);
    w.run((s, c) => shiftDays(s, c, 1));
    done(w);
    expect(coins(w)).toBe(20);
  });

  it('several times a week: stops at the target until next week', () => {
    const w = world();
    quest(w, rule({ frequency: 'week', anchorPolicy: 'calendar', timesPerPeriod: 2 }));
    done(w);
    done(w);
    expect(() => done(w)).toThrow(DONE);
    w.run((s, c) => shiftDays(s, c, 6));
    expect(() => done(w)).toThrow(DONE);
    w.run((s, c) => shiftDays(s, c, 1));
    done(w);
    expect(coins(w)).toBe(30);
  });

  it('fixed weekly schedule: can be done early, once', () => {
    const w = world();
    quest(w, rule({ frequency: 'week', anchorPolicy: 'calendar' }), { dueAt: '2026-11-20' });
    done(w);
    w.run((s, c) => shiftDays(s, c, 2));
    expect(() => done(w)).toThrow(DONE);
    expect(coins(w)).toBe(10);
    w.run((s, c) => shiftDays(s, c, 3));
    done(w);
    expect(coins(w)).toBe(20);
  });

  it('a moved or skipped quest that was not done can still be done today', () => {
    const w = world();
    quest(w, rule());
    w.run((s, c) => snoozeOccurrence(s, c, open(w).id, 3));
    done(w);
    expect(coins(w)).toBe(10);

    const skipped = world();
    quest(skipped, rule());
    skipped.run((s, c) => skipOccurrence(s, c, open(skipped).id));
    done(skipped);
    expect(coins(skipped)).toBe(10);
  });
});
