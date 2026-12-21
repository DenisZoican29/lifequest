/**
 * When Today offers a signed-out person an account (addendum A6, FR-S8). Everything they did lives
 * on this one device, so the card waits until there is progress worth keeping, and rests after "no".
 */
import { daysBetween } from './dates';
import type { LocalDate, Snapshot } from './types';

/** Different days with a completed quest before the card shows. */
export const NUDGE_AFTER_DAYS = 3;
/** Rest after the first close. Short, because Safari can clear a site's data after 7 days of use without a visit. */
export const NUDGE_FIRST_REST_DAYS = 7;
/** Rest after every later close, and after signing out. */
export const NUDGE_REST_DAYS = 30;

/** The card's rest on this device. */
export interface NudgeRest {
  /** The day it was closed. */
  on: LocalDate;
  days: number;
  /** How often the card was closed. 0 when signing out started the rest. */
  closed: number;
}

/** The rest after the card is closed on `today`. */
export function closeNudge(rest: NudgeRest | undefined, today: LocalDate): NudgeRest {
  const closed = (rest?.closed ?? 0) + 1;
  return { on: today, days: closed === 1 ? NUDGE_FIRST_REST_DAYS : NUDGE_REST_DAYS, closed };
}

export function signInNudgeDue(s: Pick<Snapshot, 'occurrences'>, today: LocalDate, rest?: NudgeRest): boolean {
  // Either direction: turning the simulated date back must not bring a closed card straight back,
  // nor keep it away for longer than the rest.
  if (rest && Math.abs(daysBetween(rest.on, today)) < rest.days) return false;
  const days = new Set<LocalDate>();
  for (const o of s.occurrences) {
    if (o.status === 'completed' && o.completedOn && o.completedOn <= today) days.add(o.completedOn);
    if (days.size >= NUDGE_AFTER_DAYS) return true;
  }
  return false;
}
