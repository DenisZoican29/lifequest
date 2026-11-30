import { TABLES } from '../data/repository';
import type { ChangeSet, Settings, Snapshot, TableName } from '../domain/types';
import { DEFAULT_SETTINGS, emptySnapshot } from '../domain/types';

/**
 * Sync merge (addendum A5). Every device keeps its own full copy. When syncing, a device merges
 * three versions of the data, record by record:
 *   base   = what this device and GitHub last agreed on,
 *   local  = this device now,
 *   remote = GitHub now.
 * A record changed on only one side takes that side's version (adds and deletes included).
 * Changed differently on both sides: a delete wins; otherwise the newer edit wins.
 */

type Row = { id: string } & Record<string, unknown>;
type RowTable = Exclude<TableName, 'settings'>;
const ROW_TABLES = TABLES.filter((t): t is RowTable => t !== 'settings');

/** Settings that belong to one device and are never synced. The simulated clock is a test control. */
const DEVICE_SETTINGS: readonly string[] = ['dayOffset'];

/** JSON with sorted keys, so equal records compare equal whatever their key order. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  ) ?? 'undefined';
}

const same = (a: unknown, b: unknown) => stableJson(a) === stableJson(b);

/** When a record last changed, as far as its own fields tell. */
function stamp(r: Row): string {
  return String(r.updatedAt ?? r.completedAt ?? r.selectedAt ?? r.createdAt ?? '');
}

function mergeRow(b: Row | undefined, l: Row | undefined, r: Row | undefined): Row | undefined {
  if (same(l, r)) return l;
  if (same(l, b)) return r;
  if (same(r, b)) return l;
  // Edited on one device and deleted on the other: the delete sticks.
  if (!l || !r) return undefined;
  return stamp(r) > stamp(l) ? r : l;
}

const byId = (rows: Row[]) => new Map(rows.map((row) => [row.id, row]));

function mergeTable(base: Row[], local: Row[], remote: Row[]): Row[] {
  const b = byId(base);
  const l = byId(local);
  const r = byId(remote);
  const out: Row[] = [];
  for (const id of new Set([...l.keys(), ...r.keys(), ...b.keys()])) {
    const row = mergeRow(b.get(id), l.get(id), r.get(id));
    if (row) out.push(row);
  }
  return out;
}

function mergeSettings(b: Settings, l: Settings, r: Settings): Settings {
  const out: Record<string, unknown> = { ...l };
  const [bs, ls, rs] = [b, l, r] as unknown as Record<string, unknown>[];
  const remoteNewer = r.updatedAt > l.updatedAt;
  for (const key of new Set([...Object.keys(bs), ...Object.keys(ls), ...Object.keys(rs)])) {
    if (key === 'id' || key === 'updatedAt' || DEVICE_SETTINGS.includes(key)) continue;
    const [bv, lv, rv] = [bs[key], ls[key], rs[key]];
    const v = same(lv, rv) || same(rv, bv) ? lv : same(lv, bv) ? rv : remoteNewer ? rv : lv;
    if (v === undefined) delete out[key];
    else out[key] = v;
  }
  out.updatedAt = remoteNewer ? r.updatedAt : l.updatedAt;
  return out as unknown as Settings;
}

/**
 * Fixes what two devices can only get wrong together: the same quest logged on both (one reward,
 * one next occurrence), a goal deleted on one while the other linked a quest to it, and so on.
 */
export function repair(s: Snapshot): Snapshot {
  const first = <T>(rows: T[], key: (row: T) => string, order: (a: T, b: T) => number) => {
    const kept = new Map<string, T>();
    for (const row of [...rows].sort(order)) if (!kept.has(key(row))) kept.set(key(row), row);
    const keep = new Set(kept.values());
    return rows.filter((row) => keep.has(row));
  };
  const older = (a: { createdAt?: string; id: string }, b: { createdAt?: string; id: string }) =>
    (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id);

  const goals = new Set(s.goals.map((g) => g.id));
  const tasks = new Set(s.tasks.map((t) => t.id));
  // A deleted quest keeps only its completed occurrences (they paid coins).
  let occurrences = s.occurrences.filter((o) => tasks.has(o.taskDefinitionId) || o.status === 'completed');
  // A quest has at most one open occurrence; keep the earliest.
  const open = occurrences.filter((o) => o.status === 'open');
  const keptOpen = new Set(
    first(open, (o) => o.taskDefinitionId, (a, b) => a.scheduledFor.localeCompare(b.scheduledFor) || a.id.localeCompare(b.id)),
  );
  occurrences = occurrences.filter((o) => o.status !== 'open' || keptOpen.has(o));

  return {
    ...s,
    milestones: s.milestones.filter((m) => goals.has(m.goalId)),
    tasks: s.tasks.map((t) => {
      if (!t.goalId || goals.has(t.goalId)) return t;
      const { goalId: _gone, ...rest } = t;
      return rest;
    }),
    occurrences,
    // Each reward or purchase is paid once, even if both devices recorded it.
    wallet: first(s.wallet, (t) => t.idempotencyKey, older),
    apps: first(s.apps, (a) => a.appRef, (a, b) => a.selectedAt.localeCompare(b.selectedAt) || a.id.localeCompare(b.id)),
  };
}

export function mergeSnapshots(base: Snapshot, local: Snapshot, remote: Snapshot): Snapshot {
  const out = { settings: mergeSettings(base.settings, local.settings, remote.settings) } as Snapshot;
  for (const t of ROW_TABLES) {
    (out as unknown as Record<string, Row[]>)[t] = mergeTable(
      base[t] as unknown as Row[],
      local[t] as unknown as Row[],
      remote[t] as unknown as Row[],
    );
  }
  return repair(out);
}

/** Takes the GitHub copy as it is, keeping only this device's own settings. */
export function adoptRemote(local: Snapshot, remote: Snapshot): Snapshot {
  const settings = { ...remote.settings } as unknown as Record<string, unknown>;
  const mine = local.settings as unknown as Record<string, unknown>;
  for (const key of DEVICE_SETTINGS) settings[key] = mine[key];
  return repair({ ...remote, settings: settings as unknown as Settings });
}

/** The writes that turn `from` into `to`. */
export function diffSnapshots(from: Snapshot, to: Snapshot): ChangeSet {
  const cs: ChangeSet = { put: {}, delete: {}, guards: [] };
  if (!same(from.settings, to.settings)) cs.put.settings = [to.settings];
  for (const t of ROW_TABLES) {
    const before = byId(from[t] as unknown as Row[]);
    const after = byId(to[t] as unknown as Row[]);
    const puts = [...after.values()].filter((row) => !same(before.get(row.id), row));
    const dels = [...before.keys()].filter((id) => !after.has(id));
    if (puts.length) (cs.put as Record<string, Row[]>)[t] = puts;
    if (dels.length) cs.delete[t] = dels;
  }
  return cs;
}

export const isEmptyChange = (cs: ChangeSet) => Object.keys(cs.put).length === 0 && Object.keys(cs.delete).length === 0;

/**
 * The shareable form of a snapshot: device settings reset and rows sorted by id, so the GitHub
 * file only changes when the data does.
 */
export function shared(s: Snapshot): Snapshot {
  const settings = { ...s.settings } as unknown as Record<string, unknown>;
  const defaults = DEFAULT_SETTINGS as unknown as Record<string, unknown>;
  for (const key of DEVICE_SETTINGS) settings[key] = defaults[key];
  const out = { settings: settings as unknown as Settings } as Snapshot;
  for (const t of ROW_TABLES) {
    (out as unknown as Record<string, Row[]>)[t] = [...(s[t] as unknown as Row[])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
  return out;
}

export const sameData = (a: Snapshot, b: Snapshot) => stableJson(shared(a)) === stableJson(shared(b));

/** How many records `to` no longer has compared with `from`, out of how many `from` had. */
export function removedRecords(from: Snapshot, to: Snapshot): { removed: number; total: number } {
  let removed = 0;
  let total = 0;
  for (const t of ROW_TABLES) {
    const kept = new Set((to[t] as unknown as Row[]).map((r) => r.id));
    for (const row of from[t] as unknown as Row[]) {
      total++;
      if (!kept.has(row.id)) removed++;
    }
  }
  return { removed, total };
}

/**
 * A sync that would remove at least this many records, and more than this share of them, waits
 * for the user to choose. People rarely delete that much at once; lost or damaged data does.
 */
export const LARGE_DELETE = { minRecords: 10, share: 0.5 } as const;

export function isLargeDelete(from: Snapshot, to: Snapshot): boolean {
  const { removed, total } = removedRecords(from, to);
  return removed >= LARGE_DELETE.minRecords && removed > total * LARGE_DELETE.share;
}

/** True when there is anything worth keeping (a fresh install has nothing). */
export function hasData(s: Snapshot): boolean {
  return s.tasks.length > 0 || s.goals.length > 0 || s.wallet.length > 0 || s.settings.onboarded;
}

/** Reads a snapshot from the sync file, filling anything a newer or older app version left out. */
export function toSnapshot(data: unknown): Snapshot {
  if (!data || typeof data !== 'object') throw new Error('not a LifeQuest file');
  const d = data as Partial<Record<keyof Snapshot, unknown>>;
  const base = emptySnapshot();
  const out = { settings: { ...base.settings, ...(d.settings && typeof d.settings === 'object' ? d.settings : {}) } } as Snapshot;
  for (const t of ROW_TABLES) {
    const rows = d[t];
    if (rows !== undefined && !Array.isArray(rows)) throw new Error(`"${t}" is not a list`);
    (out as unknown as Record<string, unknown[]>)[t] = ((rows as Row[] | undefined) ?? []).filter((r) => r && typeof r.id === 'string');
  }
  return out;
}
