import { create } from 'zustand';

import { closeNudge, NUDGE_REST_DAYS, type NudgeRest } from '@/domain/sign-in-nudge';

import { deviceStorage } from './device-storage';
import { clockFor, useStore } from './store';

const KEY = 'signInNudgeRest';

/** `loaded` turns true once the saved rest is known, so a closed card never flashes on opening. */
export const useSignInNudge = create<{ loaded: boolean; rest?: NudgeRest }>(() => ({ loaded: false }));

const today = () => clockFor(useStore.getState().snapshot).today();

export async function loadSignInNudge(): Promise<void> {
  const rest = await deviceStorage.get<NudgeRest>(KEY);
  useSignInNudge.setState({ loaded: true, rest });
}

/** Rests the card, even if saving fails: it then only comes back the next time the app opens. */
async function save(rest: NudgeRest): Promise<NudgeRest> {
  useSignInNudge.setState({ rest });
  await deviceStorage.set(KEY, rest).catch(() => undefined);
  return rest;
}

/** The X on the card. */
export const closeSignInNudge = () => save(closeNudge(useSignInNudge.getState().rest, today()));

/** Signing out was a choice, so the card rests and Settings gets no dot. */
export const restSignInNudge = () => save({ on: today(), days: NUDGE_REST_DAYS, closed: 0 });

export async function resetSignInNudge(): Promise<void> {
  useSignInNudge.setState({ rest: undefined });
  await deviceStorage.remove(KEY).catch(() => undefined);
}
