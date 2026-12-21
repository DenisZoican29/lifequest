import { describe, expect, it } from 'vitest';

import { completeOccurrence, createGoal, createTask, setGoalStatus, UNDO_MS } from '../src/domain/commands';
import type { ActivityEvent } from '../src/social/api';
import { actionText, feedDays, SHARE_DELAY_MS, shareCandidates, sprigNote } from '../src/social/feed';
import { world } from './helpers';

// docs/spec-friends-activity.md. The test clock is Monday 16 Nov 2026, 10:00 local.
const at = (y: number, m: number, d: number, h: number, min = 0) => new Date(y, m - 1, d, h, min).toISOString();
const event = (id: string, name: string, occurredAt: string, extra: Partial<ActivityEvent> = {}): ActivityEvent => ({
  id,
  person: { name: name.toLowerCase(), displayName: name, color: 0 },
  kind: 'quest',
  questType: 'main',
  occurredAt,
  cheers: 0,
  cheered: false,
  ...extra,
});

describe('feed', () => {
  const events = [
    event('a', 'Maya', at(2026, 11, 18, 9, 24)),
    event('b', 'Alex', at(2026, 11, 18, 8, 10)),
    event('c', 'Sam', at(2026, 11, 17, 19, 0)),
    event('d', 'Sam', at(2026, 11, 16, 7, 0)),
    event('old', 'Sam', at(2026, 11, 15, 12, 0)), // last week (Sunday)
  ];

  it('Today shows only the viewer\'s local date, newest first', () => {
    const days = feedDays(events, '2026-11-18', 'today');
    expect(days.map((d) => d.label)).toEqual(['Today']);
    expect(days[0].events.map((e) => e.id)).toEqual(['a', 'b']);
  });

  it('This week runs Monday to Sunday, today first and earlier days below', () => {
    const days = feedDays(events, '2026-11-18', 'week');
    expect(days.map((d) => d.label)).toEqual(['Today', 'Yesterday', 'Monday 16 Nov']);
    expect(days.flatMap((d) => d.events.map((e) => e.id))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('a quiet day can still have earlier activity this week', () => {
    expect(feedDays(events, '2026-11-19', 'today')).toEqual([]);
    expect(feedDays(events, '2026-11-19', 'week').length).toBeGreaterThan(0);
  });

  it('describes the action without titles when they are private', () => {
    expect(actionText({ kind: 'quest', questType: 'main' })).toBe('finished a main quest');
    expect(actionText({ kind: 'quest', questType: 'side' })).toBe('finished a side quest');
    expect(actionText({ kind: 'quest' })).toBe('finished a quest');
    expect(actionText({ kind: 'milestone' })).toBe('reached a goal');
  });
});

describe('Sprig\'s note', () => {
  it('names the newest event from today and leaves titles out', () => {
    const note = sprigNote([
      event('a', 'Maya', at(2026, 11, 18, 9, 24), { title: 'Morning stretch' }),
      event('b', 'Alex', at(2026, 11, 18, 11, 0), { kind: 'milestone', questType: undefined }),
    ], '2026-11-18');
    expect(note).toEqual({ eventId: 'b', text: 'Alex reached a goal today!' });
  });

  it('is gone when nothing was shared today (e.g. after midnight)', () => {
    expect(sprigNote([event('a', 'Maya', at(2026, 11, 18, 23, 50))], '2026-11-19')).toBeUndefined();
  });
});

describe('what this device shares', () => {
  const off = { completions: false, milestones: false, titles: false };

  function done() {
    const w = world();
    w.run((s, c) => createTask(s, c, { title: 'Morning stretch', description: '', taskType: 'main', rewardCoins: 5, dueAt: c.today() }));
    const occ = w.s.occurrences[0];
    w.run((s, c) => completeOccurrence(s, c, occ.id));
    return { w, occ, completedAt: w.s.occurrences.find((o) => o.id === occ.id)!.completedAt! };
  }

  it('nothing while sharing is off', () => {
    const { w } = done();
    expect(shareCandidates(w.s, off, new Date())).toEqual([]);
  });

  it('only completions after sharing was turned on; titles only if chosen', () => {
    const { w, occ, completedAt } = done();
    const now = new Date(Date.parse(completedAt) + 60_000);
    const before = new Date(Date.parse(completedAt) - 60_000).toISOString();
    const after = new Date(Date.parse(completedAt) + 1).toISOString();
    expect(shareCandidates(w.s, { ...off, completions: true, completionsSince: after }, now)).toEqual([]);
    expect(shareCandidates(w.s, { ...off, completions: true, completionsSince: before }, now)).toEqual([
      { key: `quest:${occ.id}`, kind: 'quest', questType: 'main', occurredAt: completedAt },
    ]);
    expect(shareCandidates(w.s, { ...off, completions: true, completionsSince: before, titles: true }, now)[0].title).toBe('Morning stretch');
  });

  it('a completion waits until it can no longer be undone', () => {
    const { w, completedAt } = done();
    const at = (ms: number) => shareCandidates(w.s, { ...off, completions: true, completionsSince: '2000-01-01T00:00:00.000Z' }, new Date(Date.parse(completedAt) + ms));
    expect(at(UNDO_MS)).toEqual([]);
    expect(at(SHARE_DELAY_MS)).toHaveLength(1);
  });

  it('a goal marked completed is a milestone, never with its title', () => {
    const w = world();
    w.run((s, c) => createGoal(s, c, { title: 'Run a half marathon', description: '', deadline: '' }));
    const goal = w.s.goals[0];
    const since = new Date(Date.parse(goal.updatedAt) - 1000).toISOString();
    w.run((s, c) => setGoalStatus(s, c, goal.id, 'completed'));
    const [c] = shareCandidates(w.s, { ...off, milestones: true, milestonesSince: since }, new Date(Date.parse(since) + 60_000));
    expect(c).toMatchObject({ key: `goal:${goal.id}`, kind: 'milestone' });
    expect(c.title).toBeUndefined();
  });

  it('nothing older than a week, even if sharing was on', () => {
    const { w, completedAt } = done();
    const later = new Date(Date.parse(completedAt) + 8 * 86_400_000);
    expect(shareCandidates(w.s, { ...off, completions: true, completionsSince: '2000-01-01T00:00:00.000Z' }, later)).toEqual([]);
  });
});
