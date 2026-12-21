import { describe, expect, it } from 'vitest';

import { applyChangeSet } from '../src/data/repository';
import { completeOccurrence, completeOnboarding, createGoal, createTask, deleteGoal, deleteTask, setTheme, undoCompletion, updateTask } from '../src/domain/commands';
import { createClock, type Clock } from '../src/domain/dates';
import { coinBalance } from '../src/domain/economy';
import type { ChangeSet, Snapshot } from '../src/domain/types';
import { emptySnapshot } from '../src/domain/types';
import { SyncEngine, type SyncState } from '../src/sync/engine';
import { SyncError, type RemoteFile, type RemoteStore } from '../src/sync/remote';
import { MemoryKeyValue } from '../src/sync/key-value';
import { diffSnapshots, mergeSnapshots } from '../src/sync/merge';
import { BASE } from './helpers';

/** Cloud stand-in: one copy, and a save with a stale version is refused like the real API. */
class FakeCloud {
  file?: RemoteFile;
  writes = 0;
  private n = 0;
  /** Lets a test sneak in another device's save between this device's read and write. */
  beforeWrite?: () => Promise<void>;
  store(): RemoteStore {
    return {
      read: async () => (this.file ? structuredClone(this.file) : null),
      write: async (data, version) => {
        const before = this.beforeWrite;
        this.beforeWrite = undefined;
        await before?.();
        if (version !== this.file?.version) throw new SyncError('conflict', 'stale');
        this.writes++;
        this.file = { version: `v-${++this.n}`, data: structuredClone(data) };
        return this.file.version;
      },
      remove: async () => {
        this.file = undefined;
      },
    };
  }
}

let minutes = 0;
/** Each step moves the clock on a minute, so "newer edit wins" has something to compare. */
const ME = { userId: 'user-1', email: 'me@example.com' };
const tickingClock = (s: Snapshot): Clock => createClock(s.settings.dayOffset, () => new Date(BASE().getTime() + ++minutes * 60_000));

function device(gh: FakeCloud, name: string) {
  let s: Snapshot = emptySnapshot();
  const states: SyncState[] = [];
  const engine = new SyncEngine({
    storage: new MemoryKeyValue(),
    transact: async (change) => {
      s = applyChangeSet(s, diffSnapshots(s, change(s)));
    },
    current: () => s,
    onState: (st) => states.push(st),
    device: name,
    remote: () => gh.store(),
  });
  return {
    engine,
    states,
    get s() {
      return s;
    },
    run(cmd: (s: Snapshot, c: Clock) => ChangeSet) {
      s = applyChangeSet(s, cmd(s, tickingClock(s)));
    },
    titles: () => s.tasks.map((t) => t.title).sort(),
    /** Replaces this device's data, e.g. storage cleared while the sync record survived. */
    replace(next: Snapshot) {
      s = next;
    },
  };
}
type Device = ReturnType<typeof device>;

const addQuest = (d: Device, title: string, goalId?: string) => {
  d.run((s, c) => createTask(s, c, { title, description: '', taskType: 'main', goalId, rewardCoins: 10, dueAt: c.today(), recurrence: { frequency: 'day', interval: 1, anchorPolicy: 'completion' } }));
  return d.s.tasks.find((t) => t.title === title)!.id;
};
const logQuest = (d: Device, id: string) =>
  d.run((s, c) => completeOccurrence(s, c, s.occurrences.find((o) => o.taskDefinitionId === id && o.status === 'open')!.id));

async function pair() {
  const gh = new FakeCloud();
  const phone = device(gh, 'iPhone');
  const laptop = device(gh, 'Windows');
  // Real devices finish onboarding before they sync.
  for (const d of [phone, laptop]) d.run((s, c) => completeOnboarding(s, c, [], 30));
  await phone.engine.connect(ME, 'merge');
  await laptop.engine.connect(ME, 'merge');
  return { gh, phone, laptop };
}

describe('sync', () => {
  it('an undone completion disappears from the other device, even if it was already synced', async () => {
    const { phone, laptop } = await pair();
    const id = addQuest(phone, 'Read');
    const before = phone.s.occurrences.find((o) => o.taskDefinitionId === id)!;
    let done!: ChangeSet;
    phone.run((s, c) => (done = completeOccurrence(s, c, before.id)));
    await phone.engine.sync();
    await laptop.engine.sync();
    expect(laptop.s.wallet).toHaveLength(1);

    phone.run((s) => undoCompletion(s, before, done));
    await phone.engine.sync();
    await laptop.engine.sync();
    for (const d of [phone, laptop]) {
      expect(d.s.wallet).toEqual([]);
      expect(d.s.occurrences).toEqual([expect.objectContaining({ id: before.id, status: 'open' })]);
    }
  });

  it('a quest added on one device shows up on the other', async () => {
    const { phone, laptop } = await pair();
    addQuest(phone, 'Read 20 minutes');
    await phone.engine.sync();
    await laptop.engine.sync();
    expect(laptop.titles()).toEqual(['Read 20 minutes']);
  });

  it('connecting a device that already has data combines both, or takes the cloud copy', async () => {
    const gh = new FakeCloud();
    const laptop = device(gh, 'Windows');
    addQuest(laptop, 'Laptop quest');
    await laptop.engine.connect(ME, 'merge');

    const phone = device(gh, 'iPhone');
    addQuest(phone, 'Phone quest');
    expect(await phone.engine.probe()).toEqual({ remoteHasData: true, localHasData: true });
    await phone.engine.connect(ME, 'merge');
    expect(phone.titles()).toEqual(['Laptop quest', 'Phone quest']);

    const tablet = device(gh, 'iPad');
    addQuest(tablet, 'Tablet test quest');
    await tablet.engine.connect(ME, 'adopt');
    expect(tablet.titles()).toEqual(['Laptop quest', 'Phone quest']);
  });

  it('edits made on both devices before syncing are all kept', async () => {
    const { phone, laptop } = await pair();
    addQuest(phone, 'Stretch');
    addQuest(laptop, 'Walk the dog');
    await phone.engine.sync();
    await laptop.engine.sync();
    await phone.engine.sync();
    expect(phone.titles()).toEqual(['Stretch', 'Walk the dog']);
    expect(laptop.titles()).toEqual(['Stretch', 'Walk the dog']);
  });

  it('the same quest edited on both: the later edit wins', async () => {
    const { phone, laptop } = await pair();
    const id = addQuest(phone, 'Run');
    await phone.engine.sync();
    await laptop.engine.sync();
    const rename = (d: Device, title: string) =>
      d.run((s, c) => {
        const t = s.tasks.find((x) => x.id === id)!;
        return updateTask(s, c, id, { title, description: '', taskType: 'main', rewardCoins: t.rewardCoins, dueAt: t.dueAt, recurrence: t.recurrence });
      });
    rename(phone, 'Run 5 km');
    rename(laptop, 'Run 10 km'); // later
    await phone.engine.sync();
    await laptop.engine.sync();
    await phone.engine.sync();
    expect(phone.titles()).toEqual(['Run 10 km']);
    expect(laptop.titles()).toEqual(['Run 10 km']);
  });

  it('a delete reaches the other device and stays deleted', async () => {
    const { phone, laptop } = await pair();
    const id = addQuest(phone, 'Old habit');
    await phone.engine.sync();
    await laptop.engine.sync();
    laptop.run((s, c) => deleteTask(s, c, id));
    await laptop.engine.sync();
    await phone.engine.sync();
    await laptop.engine.sync();
    expect(phone.titles()).toEqual([]);
    expect(laptop.titles()).toEqual([]);
    expect(phone.s.occurrences.filter((o) => o.status === 'open')).toEqual([]);
  });

  it('a quest logged on both devices pays once and has one next occurrence', async () => {
    const { phone, laptop } = await pair();
    const id = addQuest(phone, 'Meditate');
    await phone.engine.sync();
    await laptop.engine.sync();
    logQuest(phone, id);
    logQuest(laptop, id);
    await phone.engine.sync();
    await laptop.engine.sync();
    await phone.engine.sync();
    for (const d of [phone, laptop]) {
      expect(coinBalance(d.s.wallet)).toBe(10);
      expect(d.s.occurrences.filter((o) => o.taskDefinitionId === id && o.status === 'open')).toHaveLength(1);
    }
  });

  it('coins earned on different devices add up', async () => {
    const { phone, laptop } = await pair();
    const a = addQuest(phone, 'Read');
    const b = addQuest(laptop, 'Cook');
    await phone.engine.sync();
    await laptop.engine.sync();
    await phone.engine.sync();
    logQuest(phone, a);
    logQuest(laptop, b);
    await phone.engine.sync();
    await laptop.engine.sync();
    await phone.engine.sync();
    expect(coinBalance(phone.s.wallet)).toBe(20);
    expect(coinBalance(laptop.s.wallet)).toBe(20);
  });

  it('a goal deleted on one device while the other linked a quest to it: the quest stays, unlinked', async () => {
    const { phone, laptop } = await pair();
    phone.run((s, c) => createGoal(s, c, { title: 'New job', description: '', deadline: '' }));
    await phone.engine.sync();
    await laptop.engine.sync();
    const goalId = phone.s.goals[0].id;
    phone.run((s, c) => deleteGoal(s, c, goalId));
    addQuest(laptop, 'Update CV', goalId);
    await phone.engine.sync();
    await laptop.engine.sync();
    await phone.engine.sync();
    for (const d of [phone, laptop]) {
      expect(d.s.goals).toEqual([]);
      expect(d.s.tasks.map((t) => [t.title, t.goalId])).toEqual([['Update CV', undefined]]);
    }
  });

  it('another device saving in between is merged, not overwritten', async () => {
    const { gh, phone, laptop } = await pair();
    addQuest(laptop, 'From laptop');
    addQuest(phone, 'From phone');
    gh.beforeWrite = () => laptop.engine.sync();
    await phone.engine.sync();
    await laptop.engine.settle();
    await laptop.engine.sync();
    expect(phone.titles()).toEqual(['From laptop', 'From phone']);
    expect(laptop.titles()).toEqual(['From laptop', 'From phone']);
  });

  it('nothing is saved to the cloud when nothing changed', async () => {
    const { gh, phone } = await pair();
    const writes = gh.writes;
    await phone.engine.sync();
    await phone.engine.sync();
    expect(gh.writes).toBe(writes);
  });

  it('a change made while syncing is never lost', async () => {
    const { gh, phone, laptop } = await pair();
    addQuest(laptop, 'Laptop');
    await laptop.engine.sync();
    // The phone adds a quest after reading the cloud copy but before its merge is applied.
    const read = gh.store().read;
    let added = false;
    phone.engine['deps'].remote = () => ({
      ...gh.store(),
      read: async () => {
        const f = await read();
        if (!added) {
          added = true;
          addQuest(phone, 'Phone, mid-sync');
        }
        return f;
      },
    });
    await phone.engine.sync();
    await laptop.engine.sync();
    expect(phone.titles()).toEqual(['Laptop', 'Phone, mid-sync']);
    expect(laptop.titles()).toEqual(['Laptop', 'Phone, mid-sync']);
  });

  it('the simulated day stays on each device; other settings sync', async () => {
    const { phone, laptop } = await pair();
    phone.run((s, c) => completeOnboarding(s, c, [], 30));
    phone.run((s, c) => setTheme(s, c, 'dark'));
    laptop.run((s) => ({ put: { settings: [{ ...s.settings, dayOffset: 5 }] }, delete: {}, guards: [] }));
    await phone.engine.sync();
    await laptop.engine.sync();
    expect(laptop.s.settings).toMatchObject({ theme: 'dark', onboarded: true, dayOffset: 5 });
    await phone.engine.sync();
    expect(phone.s.settings.dayOffset).toBe(0);
  });

  it('a sign-in the cloud refuses leaves the device unconnected', async () => {
    const gh = new FakeCloud();
    const d = device(gh, 'x');
    d.engine['deps'].remote = () => ({ read: async () => { throw new SyncError('auth', 'bad token'); }, write: async () => '', remove: async () => {} });
    await expect(d.engine.connect(ME, 'merge')).rejects.toThrow('bad token');
    expect(d.engine.connected).toBe(false);
    // Never left "off", so the sign-in card stays and shows the error.
    expect(d.states.every((st) => st.status === 'off')).toBe(true);
  });

  it('a sync error is shown, and the next sync recovers', async () => {
    const { gh, phone } = await pair();
    const real = phone.engine['deps'].remote!;
    phone.engine['deps'].remote = () => ({ read: async () => { throw new SyncError('network', 'offline'); }, write: async () => '', remove: async () => {} });
    addQuest(phone, 'Offline quest');
    await phone.engine.sync();
    expect(phone.states.at(-1)).toMatchObject({ status: 'error', error: 'offline' });
    phone.engine['deps'].remote = real;
    await phone.engine.sync();
    expect(phone.states.at(-1)?.status).toBe('idle');
    expect((gh.file!.data as { data: Snapshot }).data.tasks.map((t) => t.title)).toEqual(['Offline quest']);
  });

  describe('data-loss guards', () => {
    const cloudTitles = (gh: FakeCloud) => (gh.file!.data as { data: Snapshot }).data.tasks.map((t) => t.title).sort();
    const twelve = Array.from({ length: 12 }, (_, i) => `Quest ${String(i + 1).padStart(2, '0')}`);

    async function synced() {
      const p = await pair();
      for (const title of twelve) addQuest(p.phone, title);
      await p.phone.engine.sync();
      await p.laptop.engine.sync();
      return p;
    }

    it('a device whose data vanished downloads the synced copy instead of wiping it', async () => {
      const { gh, phone, laptop } = await synced();
      phone.replace(emptySnapshot());
      await phone.engine.sync();
      expect(phone.titles()).toEqual(twelve);
      expect(cloudTitles(gh)).toEqual(twelve);
      await laptop.engine.sync();
      expect(laptop.titles()).toEqual(twelve);
    });

    it('a sync that would remove most of the data changes nothing and waits for a choice', async () => {
      const { gh, phone } = await synced();
      // Data lost, then onboarding redone offline: the device has something, but not the old data.
      phone.replace(emptySnapshot());
      phone.run((s, c) => completeOnboarding(s, c, [], 30));
      const writes = gh.writes;
      await phone.engine.sync();
      expect(phone.states.at(-1)).toMatchObject({ status: 'error', errorCode: 'large-delete' });
      expect(phone.states.at(-1)?.error).toMatch(/remove 24 of your 24 saved items/);
      expect(gh.writes).toBe(writes);
      expect(cloudTitles(gh)).toEqual(twelve);
      expect(phone.titles()).toEqual([]);
      // Automatic syncs keep waiting rather than applying it.
      await phone.engine.sync();
      expect(gh.writes).toBe(writes);
    });

    it('"Keep everything" brings back what either side has', async () => {
      const { gh, phone, laptop } = await synced();
      phone.replace(emptySnapshot());
      phone.run((s, c) => completeOnboarding(s, c, [], 30));
      addQuest(phone, 'New after reinstall');
      await phone.engine.sync();
      await phone.engine.resolveLargeDelete('keep-all');
      expect(phone.states.at(-1)?.status).toBe('idle');
      expect(phone.titles()).toEqual([...twelve, 'New after reinstall'].sort());
      expect(cloudTitles(gh)).toEqual([...twelve, 'New after reinstall'].sort());
      await laptop.engine.sync();
      expect(laptop.titles()).toEqual([...twelve, 'New after reinstall'].sort());
    });

    it('"Remove them" applies the removals everywhere', async () => {
      const { gh, phone, laptop } = await synced();
      for (const t of phone.s.tasks.slice(0, 10)) phone.run((s, c) => deleteTask(s, c, t.id));
      await phone.engine.sync();
      expect(phone.states.at(-1)?.errorCode).toBe('large-delete');
      await phone.engine.resolveLargeDelete('delete');
      expect(phone.states.at(-1)?.status).toBe('idle');
      expect(cloudTitles(gh)).toHaveLength(2);
      await laptop.engine.sync();
      expect(laptop.titles()).toHaveLength(2);
    });

    it('also protects this device when the cloud copy lost most of its data', async () => {
      const { gh, phone } = await synced();
      const file = gh.file!.data as { data: Snapshot };
      gh.file = { version: 'v-damaged', data: { ...file, data: { ...emptySnapshot(), settings: file.data.settings } } };
      await phone.engine.sync();
      expect(phone.states.at(-1)?.errorCode).toBe('large-delete');
      expect(phone.titles()).toEqual(twelve);
      await phone.engine.resolveLargeDelete('keep-all');
      expect(phone.titles()).toEqual(twelve);
      expect(cloudTitles(gh)).toEqual(twelve);
    });

    it('everyday deletes sync without asking', async () => {
      const { gh, phone, laptop } = await synced();
      for (const t of phone.s.tasks.slice(0, 3)) phone.run((s, c) => deleteTask(s, c, t.id));
      await phone.engine.sync();
      expect(phone.states.at(-1)?.status).toBe('idle');
      expect(cloudTitles(gh)).toHaveLength(9);
      await laptop.engine.sync();
      expect(laptop.titles()).toHaveLength(9);
    });
  });

  it('merging is a no-op when nothing changed anywhere', () => {
    const d = device(new FakeCloud(), 'x');
    addQuest(d, 'A');
    expect(mergeSnapshots(d.s, d.s, d.s)).toEqual(d.s);
  });
});
