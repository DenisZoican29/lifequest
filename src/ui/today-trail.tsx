import { BlurTargetView, BlurView } from 'expo-blur';
import { useEffect, useId, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { ClipPath, Defs, G, Image, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import type { TodayProgress } from '@/domain/selectors';

import { Mascot, type Mood } from './art';
import { Ionicons, T } from './components';
import { nativeDriver, useReducedMotion } from './motion';
import { ProgressRing } from './progress-ring';
import { font, radius, softShadow, space, TOUCH, useIsDark, usePalette } from './theme';

const forestPhoto = require('../../assets/images/trail-journal-forest.jpg');
const rollingRidge = 'M0 16 C0 9 3 6 10 6 C21 4 32 13 44 8 C57 4 69 -4 83 1 C94 1 100 7 100 16 '
  + 'L100 86 C100 92 96 94 88 95 C67 99 30 95 14 99 C6 99 0 94 0 86 Z';
const petSize = 82;
const photoInk = '#F5FAF3';
const photoMuted = '#DEEBE0';
const blurMethod = 'dimezisBlurViewSdk31Plus';

export function TodayTrail({ title, date, onSettings, progress, mood, side, children }: {
  title: string;
  date: string;
  onSettings: () => void;
  progress: TodayProgress;
  mood: Mood;
  side: boolean;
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
        style={styles.hero}
        onLayout={({ nativeEvent: { layout: { width, height } } }) => {
          setHeroSize((size) => size.width === width && size.height === height ? size : { width, height });
        }}>
        <View style={styles.heading}>
          <View style={styles.grow}>
            <Text accessibilityRole="header" style={styles.title}>{title}</Text>
            <T kind="body" color={photoMuted}>{date}</T>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Settings"
            onPress={onSettings}
            style={({ pressed }) => [styles.settings, pressed && styles.pressed]}>
            <Ionicons name="settings-outline" size={20} color={photoInk} aria-hidden />
          </Pressable>
        </View>
      </View>

      <View style={styles.progressRow}>
        {(progress.total > 0 || progress.optional > 0) && (
          <BlurView blurTarget={blurTarget} blurMethod={blurMethod} tint={dark ? 'dark' : 'light'} intensity={36}
            style={[styles.progressGlass, { borderColor: p.border }]}>
            <View style={[styles.progressContent, { backgroundColor: `${p.surface}ED` }]}>
              <TrailProgress progress={progress} side={side} />
            </View>
          </BlurView>
        )}
        <TrailPet mood={mood} />
      </View>

      <View style={[styles.tabDock, { backgroundColor: p.surface, borderColor: p.border }, softShadow(p)]}>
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
 * The ring counts what is needed today plus anything logged (addendum A7). Quests that can wait,
 * like "3 times a week" with days to spare, are shown as optional instead of as missing. Rose is
 * kept for when something actually slipped; an untouched day on track stays neutral.
 */
function TrailProgress({ progress, side }: { progress: TodayProgress; side: boolean }) {
  const p = usePalette();
  const { logged, total, left, optional, slipped } = progress;
  const noun = side ? 'side quest' : 'quest';
  const plural = (n: number) => `${n} ${noun}${n === 1 ? '' : 's'}`;
  const canWait = optional > 0 ? `${optional} optional` : undefined;

  if (total === 0) {
    // Nothing needed today, but there is something you could do: say so calmly.
    return (
      <>
        <View accessible accessibilityRole="image" accessibilityLabel="On track"
          style={[styles.ring, styles.onTrack, { backgroundColor: p.mint }]}>
          <Ionicons name="checkmark" size={24} color={p.forest} aria-hidden />
        </View>
        <View style={styles.grow}>
          <T kind="bodyStrong">On track · nothing needed today</T>
          <T kind="meta">{plural(optional)} can wait for another day</T>
        </View>
      </>
    );
  }

  const tone = left === 0
    ? { arc: p.forestBright, track: p.track, ink: p.forest }
    : logged > 0 ? { arc: p.gold, track: p.track, ink: p.goldInk }
      : slipped ? { arc: p.roseInk, track: p.rose, ink: p.roseInk }
        : { arc: p.forest, track: p.track, ink: p.ink };
  const meta = [`${logged} of ${plural(total)} logged today`, canWait].filter(Boolean).join(' · ');

  return (
    <>
      <View accessible accessibilityRole="progressbar"
        accessibilityLabel={`${logged} of ${plural(total)} logged today${left === 0 ? '' : `, ${left} left`}${canWait ? `, ${canWait}` : ''}`}
        aria-valuemin={0} aria-valuemax={total} aria-valuenow={logged}
        style={[styles.ring, { backgroundColor: p.surface }]}>
        <ProgressRing ratio={logged / total} size={46} stroke={5} color={tone.arc} track={tone.track}>
          <Text maxFontSizeMultiplier={1.2} style={[styles.ringCount, { color: tone.ink, fontSize: `${logged}/${total}`.length > 4 ? 10 : 13 }]}>
            {logged}/{total}
          </Text>
        </ProgressRing>
      </View>
      <View style={styles.grow}>
        <T kind="bodyStrong">{left === 0 ? `All ${noun}s for today logged` : `${plural(left)} left for today`}</T>
        <T kind="meta">{meta}</T>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  onTrack: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  trail: { marginHorizontal: -space.md, marginTop: -space.sm },
  hero: { minHeight: 160, paddingTop: 34, paddingHorizontal: space.lg, paddingBottom: 44 },
  heading: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  grow: { flex: 1 },
  title: {
    color: photoInk,
    fontFamily: Platform.select({ android: 'serif', ios: 'Georgia-Bold', default: 'Georgia, serif' }),
    fontWeight: '700',
    fontSize: 38,
  },
  settings: {
    width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center', marginRight: space.xs,
    backgroundColor: '#172D23B8', borderColor: '#D5E6D782', borderWidth: 1, borderRadius: radius.md,
  },
  pressed: { opacity: 0.76 },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: -36, marginHorizontal: space.lg },
  progressGlass: { flex: 1, borderWidth: 1, borderRadius: radius.md, overflow: 'hidden' },
  progressContent: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md },
  pet: {
    width: petSize, height: petSize, top: -space.sm, marginLeft: 'auto', alignItems: 'center', justifyContent: 'center',
  },
  ring: { borderRadius: radius.pill },
  ringCount: { fontFamily: font.bold, fontVariant: ['tabular-nums'] },
  tabDock: { marginTop: space.sm, marginHorizontal: space.sm, padding: space.xs, borderRadius: radius.md, borderWidth: 1 },
});
