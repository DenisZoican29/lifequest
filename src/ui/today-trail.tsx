import { BlurTargetView, BlurView } from 'expo-blur';
import { useEffect, useId, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { ClipPath, Defs, G, Image, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import type { TodayProgress } from '@/domain/selectors';

import { Mascot, type Mood } from './art';
import { Ionicons, T } from './components';
import { nativeDriver, useReducedMotion } from './motion';
import { ProgressRing } from './progress-ring';
import { font, radius, space, TOUCH, useIsDark, usePalette } from './theme';

const forestPhoto = require('../../assets/images/trail-journal-forest.jpg');
const rollingRidge = 'M0 16 C0 9 3 6 10 6 C21 4 32 13 44 8 C57 4 69 -4 83 1 C94 1 100 7 100 16 '
  + 'L100 86 C100 92 96 94 88 95 C67 99 30 95 14 99 C6 99 0 94 0 86 Z';
const petSize = 82;
const photoInk = '#F5FAF3';
const photoMuted = '#DEEBE0';
const blurMethod = 'dimezisBlurViewSdk31Plus';

export function TodayTrail({ title, date, onSettings, settingsDot = false, onOpenFriends, friendRequests = 0, progress, mood, side, friendMessage, onFriends, children }: {
  title: string;
  date: string;
  onSettings: () => void;
  /** A dot on Settings while this device's progress isn't backed up (FR-S8). */
  settingsDot?: boolean;
  /** Opens Friends from the icon beside Settings. */
  onOpenFriends?: () => void;
  /** Incoming friend requests, shown as a badge on the Friends icon. */
  friendRequests?: number;
  progress: TodayProgress;
  mood: Mood;
  side: boolean;
  friendMessage?: string;
  onFriends?: () => void;
  children: ReactNode;
}) {
  const p = usePalette();
  const dark = useIsDark();
  const blurTarget = useRef<ComponentRef<typeof View>>(null);
  const [heroSize, setHeroSize] = useState({ width: 0, height: 0 });

  return (
    <View style={styles.trail}>
      <BlurTargetView ref={blurTarget} pointerEvents="none" aria-hidden
        style={[StyleSheet.absoluteFill, { backgroundColor: p.canvas }]}>
        {heroSize.width > 0 && heroSize.height > 0 && <TrailPhoto {...heroSize} />}
      </BlurTargetView>

      <View
        style={[styles.hero, friendMessage && styles.heroWithFriend]}
        onLayout={({ nativeEvent: { layout: { width, height } } }) => {
          setHeroSize((size) => size.width === width && size.height === height ? size : { width, height });
        }}>
        <View style={styles.heading}>
          <View style={styles.grow}>
            <Text accessibilityRole="header" style={styles.title}>{title}</Text>
            <T kind="body" color={photoMuted}>{date}</T>
          </View>
          {onOpenFriends && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={friendRequests > 0 ? `Friends, ${friendRequests} ${friendRequests === 1 ? 'request' : 'requests'} waiting` : 'Friends'}
              onPress={onOpenFriends}
              style={({ pressed }) => [styles.settings, pressed && styles.pressed]}>
              <Ionicons name="people-outline" size={21} color={photoInk} aria-hidden />
              {friendRequests > 0 && (
                <View style={[styles.badge, { backgroundColor: p.roseInk, borderColor: '#172D23' }]}>
                  <Text maxFontSizeMultiplier={1.2} style={styles.badgeText}>{friendRequests > 9 ? '9+' : friendRequests}</Text>
                </View>
              )}
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={settingsDot ? 'Settings, not backed up' : 'Settings'}
            onPress={onSettings}
            style={({ pressed }) => [styles.settings, pressed && styles.pressed]}>
            <Ionicons name="settings-outline" size={20} color={photoInk} aria-hidden />
            {settingsDot && <View style={[styles.dot, { backgroundColor: p.gold, borderColor: '#172D23' }]} />}
          </Pressable>
        </View>
        {friendMessage && onFriends && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Sprig says: ${friendMessage} Open it in Friends`}
            onPress={onFriends}
            style={({ pressed }) => [styles.friendBubble, { backgroundColor: p.surface, borderColor: p.border }, pressed && styles.pressed]}>
            <T kind="eyebrow">Friends today</T>
            <T kind="bodyStrong">{friendMessage}</T>
            <View style={[styles.bubbleTail, { backgroundColor: p.surface, borderRightColor: p.border, borderBottomColor: p.border }]} />
          </Pressable>
        )}
      </View>

      <View style={styles.progressRow}>
        {progress.total > 0 && (
          <BlurView blurTarget={blurTarget} blurMethod={blurMethod} tint={dark ? 'dark' : 'light'} intensity={36}
            style={[styles.progressGlass, { borderColor: p.border }]}>
            <View style={[styles.progressContent, { backgroundColor: `${p.surface}ED` }]}>
              <TrailProgress progress={progress} side={side} />
            </View>
          </BlurView>
        )}
        <TrailPet mood={mood} />
      </View>

      <View style={[styles.tabDock, { backgroundColor: p.canvas }]}>
        {children}
      </View>
    </View>
  );
}

function TrailPet({ mood }: { mood: Mood }) {
  const reduced = useReducedMotion();
  const previous = useRef(mood);
  const [hop] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const justFinished = previous.current !== mood && mood === 'cheer';
    previous.current = mood;
    if (reduced || !justFinished) return;
    const animation = Animated.sequence([
      Animated.timing(hop, { toValue: -7, duration: 150, useNativeDriver: nativeDriver, isInteraction: false }),
      Animated.timing(hop, { toValue: 0, duration: 230, useNativeDriver: nativeDriver, isInteraction: false }),
    ]);
    animation.start();
    return () => {
      animation.stop();
      hop.setValue(0);
    };
  }, [hop, mood, reduced]);

  return (
    <Animated.View style={[styles.pet, { transform: [{ translateY: hop }] }]}>
      <Mascot mood={mood} size={petSize} />
    </Animated.View>
  );
}

function TrailPhoto({ width, height }: { width: number; height: number }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const clip = `rolling-ridge-${id}`;
  const shade = `trail-shade-${id}`;
  return (
    <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
      <Defs>
        <ClipPath id={clip}>
          <Path d={rollingRidge} transform={`scale(${width / 100} ${height / 100})`} />
        </ClipPath>
        <LinearGradient id={shade} x1="0%" y1="68%" x2="100%" y2="28%">
          <Stop offset="0" stopColor="#0E2017" stopOpacity={0.8} />
          <Stop offset="0.52" stopColor="#10271C" stopOpacity={0.54} />
          <Stop offset="1" stopColor="#14291F" stopOpacity={0.18} />
        </LinearGradient>
      </Defs>
      <G clipPath={`url(#${clip})`}>
        <Rect width={width} height={height} fill="#365344" />
        <Image href={forestPhoto} width={width} height={height} preserveAspectRatio="xMidYMid slice" />
        <Rect width={width} height={height} fill={`url(#${shade})`} />
      </G>
    </Svg>
  );
}

/**
 * The ring counts every quest open today (addendum A7), so the day only reads as done when it is.
 * Until then the text encourages: start with what is late, or pick one and get going. Rose is kept
 * for when something actually slipped; an untouched day with nothing late stays neutral.
 */
function TrailProgress({ progress, side }: { progress: TodayProgress; side: boolean }) {
  const p = usePalette();
  const { logged, total, left, more, slipped } = progress;
  const noun = side ? 'side quest' : 'quest';
  const plural = (n: number) => `${n} ${noun}${n === 1 ? '' : 's'}`;
  const done = left === 0;
  // Everything was logged once today, but a target (2 of 5 this week) is still open in the list.
  const partly = done && more > 0;
  const tone = done
    ? { arc: p.forestBright, track: p.track, ink: p.forest }
    : logged > 0 ? { arc: p.gold, track: p.track, ink: p.goldInk }
      : slipped ? { arc: p.roseInk, track: p.rose, ink: p.roseInk }
        : { arc: p.forest, track: p.track, ink: p.ink };
  const nudge = partly
    ? `${more} ${more === 1 ? 'has' : 'have'} more to go`
    : done
    ? 'Well done!'
    : slipped && logged === 0 ? 'Some are late. Start with those.'
      : logged > 0 ? 'Nice start. Keep going!'
        : 'Pick one and get started.';

  return (
    <>
      <View accessible accessibilityRole="progressbar"
        accessibilityLabel={`${logged} of ${plural(total)} ${partly ? 'logged' : 'done'} today${partly ? `, ${nudge}` : done ? '' : `, ${left} to go`}`}
        aria-valuemin={0} aria-valuemax={total} aria-valuenow={logged}
        style={[styles.ring, { backgroundColor: p.surface }]}>
        <ProgressRing ratio={logged / total} size={46} stroke={5} color={tone.arc} track={tone.track}>
          <Text maxFontSizeMultiplier={1.2} style={[styles.ringCount, { color: tone.ink, fontSize: `${logged}/${total}`.length > 4 ? 10 : 13 }]}>
            {logged}/{total}
          </Text>
        </ProgressRing>
      </View>
      <View style={styles.grow}>
        <T kind="bodyStrong">{partly ? 'All logged today' : done ? `All ${noun}s done today` : `${plural(left)} to go today`}</T>
        <T kind="meta">{logged} of {total} {partly ? 'logged' : 'done'} · {nudge}</T>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  trail: { marginHorizontal: -space.md, marginTop: -space.sm },
  hero: { minHeight: 160, paddingTop: 34, paddingHorizontal: space.lg, paddingBottom: 44 },
  heroWithFriend: { minHeight: 260 },
  friendBubble: {
    position: 'absolute', left: space.lg, right: 100, bottom: 60, minHeight: TOUCH,
    paddingHorizontal: space.md, paddingVertical: space.sm, borderWidth: 1, borderRadius: radius.md,
    gap: 2,
  },
  bubbleTail: {
    position: 'absolute', right: 12, bottom: -7, width: 13, height: 13,
    transform: [{ rotate: '45deg' }], borderRightWidth: 1, borderBottomWidth: 1,
  },
  heading: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  grow: { flex: 1 },
  title: {
    color: photoInk,
    fontFamily: font.display,
    fontSize: 38,
    lineHeight: 46,
  },
  settings: {
    width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center', marginRight: space.xs,
    backgroundColor: '#172D23B8', borderColor: '#D5E6D782', borderWidth: 1, borderRadius: radius.md,
  },
  pressed: { opacity: 0.76 },
  badge: {
    position: 'absolute', top: -5, right: -5, minWidth: 20, height: 20, paddingHorizontal: 5,
    borderRadius: 10, borderWidth: 2, alignItems: 'center', justifyContent: 'center',
  },
  dot: { position: 'absolute', top: -4, right: -4, width: 14, height: 14, borderRadius: 7, borderWidth: 2 },
  badgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: -36, marginHorizontal: space.lg },
  progressGlass: { flex: 1, borderWidth: 1, borderRadius: radius.md, overflow: 'hidden' },
  progressContent: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md },
  pet: {
    width: petSize, height: petSize, top: -space.sm, marginLeft: 'auto', alignItems: 'center', justifyContent: 'center',
  },
  ring: { borderRadius: radius.pill },
  ringCount: { fontFamily: font.bold, fontVariant: ['tabular-nums'] },
  tabDock: { marginTop: space.sm, marginHorizontal: space.lg },
});
