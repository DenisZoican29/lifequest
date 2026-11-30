import { afterEach, describe, expect, it, vi } from 'vitest';

import { applyChangeSet } from '../src/data/repository';
import { completeOnboarding, createTask } from '../src/domain/commands';
import { createClock } from '../src/domain/dates';
import type { Snapshot } from '../src/domain/types';
import { emptySnapshot } from '../src/domain/types';
import { SyncEngine, type SyncState } from '../src/sync/engine';
import { MemoryKeyValue } from '../src/sync/key-value';
import { diffSnapshots } from '../src/sync/merge';
import type { RemoteFile, RemoteStore } from '../src/sync/remote';
import { BASE } from './helpers';

const ME = { userId: 'user-1', email: 'me@example.com' };

function setup() {
  let file: RemoteFile | undefined;
  let reads = 0;
  const remote: RemoteStore = {
    read: async () => {
      reads++;
      return file ? structuredClone(file) : null;
    },
    write: async (data) => {
      file = { version: `v${reads}`, data: structuredClone(data) };
      return file.version;
    },
    remove: async () => {
      file = undefined;
    },
  };
  let s: Snapshot = emptySnapshot();
  const clock = createClock(0, () => BASE());
  s = applyChangeSet(s, completeOnboarding(s, clock, [], 30));
  const storage = new MemoryKeyValue();
  const states: SyncState[] = [];
  const engine = new SyncEngine({
    storage,
    transact: async (change) => {
      s = applyChangeSet(s, diffSnapshots(s, change(s)));
    },
    current: () => s,
    onState: (st) => states.push(st),
    device: 'test',
    remote: () => remote,
  });
  const addQuest = (title: string) => {
    s = applyChangeSet(s, createTask(s, clock, { title, description: '', taskType: 'main', rewardCoins: 10, dueAt: clock.today(), recurrence: { frequency: 'day', interval: 1, anchorPolicy: 'completion' } }));
  };
  return { engine, storage, states, addQuest, cloud: () => file, reads: () => reads };
}

afterEach(() => vi.useRealTimers());

describe('sync as a signed-in account', () => {
  it('shows who it syncs as, and comes back connected after a restart', async () => {
    const { engine, storage, states } = setup();
    await engine.connect(ME, 'merge');
    expect(states.at(-1)).toMatchObject({ status: 'idle', account: ME });
    const restarted = new SyncEngine({ ...engine['deps'], storage });
    await restarted.start();
    expect(restarted.account).toEqual(ME);
  });

  it('a device still holding a GitHub sync connection starts signed out, keeping its data', async () => {
    const { engine, storage, states } = setup();
    await storage.set('config', { owner: 'sam', repo: 'lifequest-data', token: 'github_pat_x', connectedAt: '2026-11-22T10:00:00Z' });
    await storage.set('base', emptySnapshot());
    await engine.start();
    expect(engine.connected).toBe(false);
    expect(states.at(-1)).toEqual({ status: 'off' });
    expect(await storage.get('config')).toBeUndefined();
    expect(await storage.get('base')).toBeUndefined();
  });

  it('"Delete my cloud data" deletes the cloud copy and stops syncing', async () => {
    const { engine, addQuest, cloud } = setup();
    addQuest('Run');
    await engine.connect(ME, 'merge');
    expect(cloud()).toBeDefined();
    await engine.deleteCloudData();
    expect(cloud()).toBeUndefined();
    expect(engine.connected).toBe(false);
  });

  it('a steady stream of edits still syncs at least every 10 seconds', async () => {
    const { engine, reads } = setup();
    await engine.connect(ME, 'merge');
    vi.useFakeTimers();
    const before = reads();
    // An edit every second for 12 seconds: each one would push a plain 2 s debounce back.
    for (let i = 0; i < 12; i++) {
      engine.schedule();
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(reads()).toBeGreaterThan(before);
  });

  it('a change waiting for its sync is reported as pending until it syncs', async () => {
    const { engine } = setup();
    await engine.connect(ME, 'merge');
    vi.useFakeTimers();
    engine.schedule();
    expect(engine.pending).toBe(true);
    await engine.sync();
    expect(engine.pending).toBe(false);
  });
});
