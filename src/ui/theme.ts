import { Platform, useColorScheme, type ViewStyle } from 'react-native';

import type { QuestColor } from '@/domain/types';
import { useStore } from '@/state/store';

/**
 * Tokens from LifeQuest_Design_Specification_v1 §02:
 * Forest #316E54 · Mint #D5F2D1 · Sky #BDE7F6 · Peach #FFE4D1 · Gold #F9C766
 * Lavender #E7DFF9 · Ink #273D35 · Paper #FFFDF7. Soft optimism with strong readability.
 */
const light = {
  canvas: '#F7FAF8',
  surface: '#FFFFFF',
  border: '#E6ECE6',
  ink: '#273D35',
  muted: '#55655D',
  faint: '#93A39A',

  forest: '#316E54',
  forestBright: '#3F8F66',
  onForest: '#FFFFFF',
  mint: '#D5F2D1',
  /** Text on mint. Forest is too faint there in dark mode (needs 4.5:1). */
  onMint: '#316E54',
  sky: '#BDE7F6',
  peach: '#FFE4D1',
  gold: '#F9C766',
  goldInk: '#86590C',
  lavender: '#E7DFF9',
  cream: '#F8EFE3',
  rose: '#FBE3E3',
  roseInk: '#9E3B40',
  track: '#E3EAE5',
  /** Segmented control: the selected thumb must stand out from its track (3:1 in dark). */
  segment: { track: '#E3EAE5', thumb: '#FFFFFF' },
  input: { fill: '#F5F8F6', border: '#D9E3DD', selection: '#E0EFE6', accent: '#377557' },
  mapWater: '#EDF4F7',
  mapWaterDeep: '#DCE9ED',
  mapLand: '#DEE7E9',
  mapDepth: '#314952',
  mapRipple: '#56737D',
  mapEdge: '#284754',
  mapLabel: '#F5FAFC',
  questColors: { green: '#316E54', blue: '#2567AB', purple: '#6945AB', pink: '#A33F73', orange: '#A34822', gold: '#806017' } satisfies Record<QuestColor, string>,
  /** Categorical series (goals overview), fixed order; validated with the dataviz palette checks on #FFFFFF. */
  series: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#2E8C7E', '#6250d6'],

  shell: '#EEF1EA', // outside the phone-width shell on desktop
  shadow: 'rgba(39, 61, 53, 0.06)',
};

/** Dark variant keeps the same roles with calm, low-glare tints. */
const dark: typeof light = {
  canvas: '#121915',
  surface: '#1A241F',
  border: '#2A3832',
  ink: '#E6EFE9',
  muted: '#A2B4AA',
  faint: '#6F8279',

  forest: '#5FB088',
  forestBright: '#6FC497',
  onForest: '#0D1F16',
  mint: '#24402F',
  onMint: '#6FC497',
  sky: '#18333F',
  peach: '#3A2A20',
  gold: '#F9C766',
  goldInk: '#F2C76A',
  lavender: '#2B2640',
  cream: '#2D2820',
  rose: '#3D2224',
  roseInk: '#F08F92',
  track: '#2A3832',
  segment: { track: '#0B100D', thumb: '#4D685A' },
  input: { fill: '#202D26', border: '#35473D', selection: '#30483A', accent: '#87C8A2' },
  mapWater: '#21313B',
  mapWaterDeep: '#2D4654',
  mapLand: '#344752',
  mapDepth: '#0B161E',
  mapRipple: '#95B1BC',
  mapEdge: '#142831',
  mapLabel: '#F5FAFC',
  questColors: { green: '#79C89D', blue: '#83B8F5', purple: '#B9A1F8', pink: '#F097C4', orange: '#F8A379', gold: '#E8BE5E' },
  /** Same hues, stepped for the dark surface (validated on #1A241F). */
  series: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#3FA392', '#9085e9'],

  shell: '#0C110E',
  shadow: 'rgba(0, 0, 0, 0.3)',
};

export type Palette = typeof light;

export function useIsDark(): boolean {
  const system = useColorScheme();
  const pref = useStore((s) => s.snapshot.settings.theme);
  return pref === 'dark' || (pref !== 'light' && system === 'dark');
}

export function usePalette(): Palette {
  return useIsDark() ? dark : light;
}

/**
 * Lato for UI and body (spec §02); Bitter, a slab serif like trail signage, for screen titles and
 * big numbers. Use families, not fontWeight, so web and native match.
 */
export const font = {
  regular: 'Lato_400Regular',
  bold: 'Lato_700Bold',
  black: 'Lato_900Black',
  display: 'Bitter_700Bold',
} as const;

/** 4 pt grid; card padding 16. */
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
/** Chips and small controls 10, controls 12, cards 16, hero cards and dialogs 24, pills fully round. */
export const radius = { sm: 10, md: 12, lg: 16, xl: 24, pill: 999 } as const;
export const TOUCH = 44;
/** Mobile reference width 390; the desktop POC centres a phone-width shell. */
export const SHELL_WIDTH = 430;
export const TAB_BAR_SPACE = 100;

/**
 * Keyboard focus ring for rows inside a clipped card: the browser draws its ring outside the row,
 * where the card's rounded corners cut it off. It only shows for keyboard focus.
 */
export function insetFocus(p: Palette): ViewStyle {
  return Platform.OS === 'web' ? ({ outlineColor: p.forest, outlineOffset: -3, outlineWidth: 2 } as ViewStyle) : {};
}

export function softShadow(p: Palette): ViewStyle {
  return Platform.select<ViewStyle>({
    web: { boxShadow: `0 2px 10px ${p.shadow}` } as ViewStyle,
    default: { shadowColor: '#273D35', shadowOpacity: 0.06, shadowRadius: 10, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  })!;
}
