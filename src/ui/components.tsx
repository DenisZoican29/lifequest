/**
 * LifeQuest component kit (design spec §03): flat rounded actions, soft status chips,
 * tinted cards, calm progress. One primary action per screen.
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useId, useRef, type ComponentProps, type ComponentRef, type ReactNode } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Coin, Mascot, type Mood } from './art';
import { inputStyles, useInputFrame } from './form-controls';
import { font, insetFocus, radius, softShadow, space, TAB_BAR_SPACE, TOUCH, usePalette, type Palette } from './theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];
export { Ionicons };

// ---------------------------------------------------------------- layout

export function Screen({
  children,
  edges,
  tabs,
  hero,
  footer,
}: {
  children: ReactNode;
  edges?: ('top' | 'bottom')[];
  /** Reserve room for the bottom tab bar. */
  tabs?: boolean;
  /** Full-bleed content above the padded column. */
  hero?: ReactNode;
  /** An action area that stays visible below the scrollable content. */
  footer?: ReactNode;
}) {
  const p = usePalette();
  return (
    <SafeAreaView edges={edges ?? (hero ? [] : ['top'])} style={{ flex: 1, backgroundColor: p.canvas }}>
      <ScrollView
        contentContainerStyle={{ flexGrow: 1, paddingBottom: tabs ? TAB_BAR_SPACE : footer ? space.lg : space.xxl }}
        automaticallyAdjustKeyboardInsets={Platform.OS === 'ios' && footer ? true : undefined}
        keyboardShouldPersistTaps="handled"
        // Web: keyboard focus scrolls to clear of the floating tab bar, not under it.
        style={[{ backgroundColor: p.canvas }, tabs && Platform.OS === 'web' && ({ scrollPaddingBottom: TAB_BAR_SPACE } as ViewStyle)]}>
        {hero}
        <View style={styles.column}>{children}</View>
      </ScrollView>
      {footer}
    </SafeAreaView>
  );
}

/** Eyebrow + title + subtitle, e.g. "KEEP GOING / Your quests / Choose what to do next." */
export function ScreenHeader({ eyebrow, title, subtitle, right }: { eyebrow?: string; title: string; subtitle?: string; right?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.md, marginBottom: space.xs }}>
      <View style={{ flex: 1, gap: 2 }}>
        {eyebrow ? <T kind="eyebrow">{eyebrow}</T> : null}
        <T kind="display" accessibilityRole="header">
          {title}
        </T>
        {subtitle ? <T kind="muted">{subtitle}</T> : null}
      </View>
      {right}
    </View>
  );
}

export type CardTone = 'surface' | 'mint' | 'sky' | 'peach' | 'lavender' | 'cream' | 'rose';

export function toneBg(p: Palette, tone: CardTone): string {
  return { surface: p.surface, mint: p.mint, sky: p.sky, peach: p.peach, lavender: p.lavender, cream: p.cream, rose: p.rose }[tone];
}

export function Card({ children, style, tone = 'surface', hero }: { children: ReactNode; style?: StyleProp<ViewStyle>; tone?: CardTone; hero?: boolean }) {
  const p = usePalette();
  const surface = tone === 'surface';
  return (
    <View
      style={[
        styles.card,
        hero && styles.heroCard,
        { backgroundColor: toneBg(p, tone), borderColor: surface ? p.border : 'transparent' },
        style,
      ]}>
      {children}
    </View>
  );
}

export function Row({ children, style, gap = space.sm }: { children: ReactNode; style?: StyleProp<ViewStyle>; gap?: number }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, style]}>{children}</View>;
}

export function FormFooter({ children }: { children: ReactNode }) {
  const p = usePalette();
  return <View style={[styles.formFooter, { backgroundColor: p.surface, borderColor: p.border }]}>{children}</View>;
}

// ---------------------------------------------------------------- text

type TextKind = 'display' | 'title' | 'h2' | 'h3' | 'big' | 'figure' | 'figureSmall' | 'body' | 'bodyStrong' | 'muted' | 'small' | 'meta' | 'eyebrow';

export function T({
  kind = 'body',
  color,
  style,
  children,
  numberOfLines,
  accessibilityRole,
}: {
  kind?: TextKind;
  color?: string;
  style?: StyleProp<TextStyle>;
  children: ReactNode;
  numberOfLines?: number;
  accessibilityRole?: 'header';
}) {
  const p = usePalette();
  const c = color ?? (kind === 'muted' || kind === 'small' || kind === 'meta' ? p.muted : p.ink);
  return (
    <Text accessibilityRole={accessibilityRole} numberOfLines={numberOfLines} style={[textStyles[kind], { color: c }, style]}>
      {children}
    </Text>
  );
}

export function SectionLabel({ children, right }: { children: string; right?: ReactNode }) {
  return (
    <Row style={{ justifyContent: 'space-between', marginTop: space.md }}>
      <T kind="eyebrow">{children}</T>
      {right}
    </Row>
  );
}

// ---------------------------------------------------------------- actions

export type ButtonKind = 'primary' | 'secondary' | 'tertiary' | 'danger' | 'ghost';

function buttonColors(p: Palette, kind: ButtonKind) {
  return {
    primary: { bg: p.forest, fg: p.onForest, border: p.forest },
    secondary: { bg: p.mint, fg: p.onMint, border: p.mint },
    tertiary: { bg: p.surface, fg: p.ink, border: p.border },
    danger: { bg: p.rose, fg: p.roseInk, border: p.rose },
    ghost: { bg: 'transparent', fg: p.forest, border: 'transparent' },
  }[kind];
}

export function Button({
  title,
  onPress,
  kind = 'primary',
  icon,
  disabled,
  compact,
  style,
  accessibilityLabel,
  trailing,
}: {
  title: string;
  onPress: () => void;
  kind?: ButtonKind;
  icon?: IconName;
  disabled?: boolean;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  trailing?: ReactNode;
}) {
  const p = usePalette();
  const c = buttonColors(p, kind);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        compact && styles.buttonCompact,
        { backgroundColor: c.bg, borderColor: c.border, opacity: disabled ? 0.45 : pressed ? 0.85 : 1 },
        style,
      ]}>
      {icon && <Ionicons name={icon} size={compact ? 16 : 18} color={c.fg} />}
      <Text style={[compact ? textStyles.buttonSmall : textStyles.button, { color: c.fg }]}>{title}</Text>
      {trailing}
    </Pressable>
  );
}

export function IconButton({ icon, onPress, label, disabled }: { icon: IconName; onPress: () => void; label: string; disabled?: boolean }) {
  const p = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [styles.iconButton, { backgroundColor: p.surface, borderColor: p.border, opacity: disabled ? 0.4 : pressed ? 0.7 : 1 }]}>
      <Ionicons name={icon} size={20} color={p.ink} />
    </Pressable>
  );
}

export function DisclosureRow({ title, summary, leading, summaryColor, expanded, onPress, inset }: {
  title: string;
  summary: string;
  leading?: ReactNode;
  summaryColor?: string;
  expanded: boolean;
  onPress: () => void;
  inset?: boolean;
}) {
  const p = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${summary}`}
      aria-expanded={expanded}
      onPress={onPress}
      style={({ pressed }) => [styles.disclosure, inset && [styles.disclosureInset, { borderColor: p.border }], pressed && { opacity: 0.7 }]}>
      {leading}
      <View style={{ flex: 1 }}>
        <T kind="bodyStrong">{title}</T>
        <T kind="meta" color={summaryColor}>{summary}</T>
      </View>
      <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={p.muted} aria-hidden />
    </Pressable>
  );
}

/**
 * A disclosure row and its content in one card: the row is the header and, when expanded, the
 * content sits below a divider on a lightly tinted background, so what belongs together reads together.
 */
export function DisclosureCard({ title, summary, leading, summaryColor, expanded, onPress, children }: {
  title: string;
  summary: string;
  leading?: ReactNode;
  summaryColor?: string;
  expanded: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const p = usePalette();
  return (
    <View style={[styles.disclosureCard, { borderColor: p.border, backgroundColor: p.surface }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}. ${summary}`}
        aria-expanded={expanded}
        onPress={onPress}
        style={({ pressed }) => [styles.disclosure, styles.disclosureCardHead, insetFocus(p), pressed && { opacity: 0.7 }]}>
        {leading}
        <View style={{ flex: 1 }}>
          <T kind="bodyStrong">{title}</T>
          <T kind="meta" color={summaryColor}>{summary}</T>
        </View>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={p.muted} aria-hidden />
      </Pressable>
      {expanded && <View style={[styles.disclosureCardBody, { borderTopColor: p.border, backgroundColor: p.canvas }]}>{children}</View>}
    </View>
  );
}

/** Selectable filter pill. */
export function Chip({ label, selected, onPress, icon }: { label: string; selected?: boolean; onPress: () => void; icon?: IconName }) {
  const p = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      aria-pressed={!!selected}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        { backgroundColor: selected ? p.mint : p.surface, borderColor: selected ? p.mint : p.border, opacity: pressed ? 0.8 : 1 },
      ]}>
      {icon && <Ionicons name={icon} size={15} color={selected ? p.onMint : p.muted} />}
      <Text style={[textStyles.chip, { color: selected ? p.onMint : p.ink }]}>{label}</Text>
    </Pressable>
  );
}

/** Pill tabs on a white track (Daily · Weekly · Side quests). */
export function Segmented<V extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: V; label: string; count?: number }[];
  value: V;
  onChange: (v: V) => void;
}) {
  const p = usePalette();
  return (
    <View style={[styles.segmented, { backgroundColor: p.segment.track, borderColor: p.track }]} accessibilityRole="tablist">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            aria-selected={active}
            onPress={() => onChange(o.value)}
            style={[styles.segment, active && [{ backgroundColor: p.segment.thumb }, softShadow(p)]]}>
            <Text numberOfLines={1} style={[textStyles.chip, { color: active ? p.ink : p.muted }]}>
              {o.label}
            </Text>
            {o.count ? (
              <View style={[styles.count, { backgroundColor: active ? p.forest : p.rose }]}>
                <Text style={[textStyles.meta, { color: active ? p.onForest : p.roseInk, fontFamily: font.bold }]}>{o.count}</Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

/** View navigation between adjacent lists. Use Segmented for field values and settings. */
export function UnderlineTabs<V extends string>({ options, value, onChange, label, fit = false, appearance = 'underline' }: {
  options: { value: V; label: string; accessibilityLabel?: string; trailing?: ReactNode; count?: number }[];
  value: V;
  onChange: (v: V) => void;
  label: string;
  /** Size tabs to their labels (still filling the row), so a short "All" leaves room for longer ones. */
  fit?: boolean;
  appearance?: 'underline' | 'pills';
}) {
  const p = usePalette();
  const pills = appearance === 'pills';
  return (
    <View accessibilityRole="tablist" aria-label={label} style={[
      styles.underlineTabs,
      pills ? styles.pillTabs : { borderBottomColor: p.border },
    ]}>
      {options.map((o) => {
        const selected = value === o.value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityLabel={o.accessibilityLabel ?? o.label}
            aria-selected={selected}
            onPress={() => onChange(o.value)}
            style={({ pressed }) => [
              styles.underlineTab,
              fit && styles.underlineTabFit,
              pills && styles.pillTab,
              pills && selected && { backgroundColor: p.forest },
              pressed && { opacity: 0.7 },
            ]}>
            <View style={styles.underlineTitle}>
              <T kind="bodyStrong" color={selected ? pills ? p.onForest : p.ink : p.muted} style={{ flexShrink: 1, textAlign: 'center' }}>{o.label}</T>
              {o.trailing}
              {!!o.count && <View aria-hidden><T kind="meta" color={p.roseInk}>{o.count}</T></View>}
            </View>
            {selected && !pills && <View aria-hidden style={[styles.underline, { backgroundColor: p.forest }]} />}
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field({
  label,
  value,
  onChangeText,
  placeholder,
  multiline,
  numeric,
  hint,
  error,
  inline,
  secure,
  plain,
}: {
  label: string;
  value: string;
  onChangeText: (s: string) => void;
  placeholder?: string;
  multiline?: boolean;
  numeric?: boolean;
  hint?: string;
  error?: string;
  inline?: boolean;
  /** Hides what is typed (tokens). */
  secure?: boolean;
  /** No auto-capitalising or autocorrect (names, codes, tokens). */
  plain?: boolean;
}) {
  const { palette: p, focusHandlers, frame, highlighted } = useInputFrame({ invalid: Boolean(error) });
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const errorId = useId();
  // A new error moves you to the field it is about (and scrolls it into view).
  const invalid = Boolean(error);
  useEffect(() => {
    if (invalid) input.current?.focus();
  }, [invalid]);
  // Web only: react-native has no typed props for these.
  const describe = (Platform.OS === 'web' && invalid ? { 'aria-invalid': true, 'aria-describedby': errorId } : {}) as object;
  return (
    <View style={{ gap: 6, marginBottom: inline ? 0 : space.md }}>
      <View style={inline ? [styles.inlineField, { borderColor: p.border }] : styles.fieldStack}>
        <T kind="small" color={p.ink} style={[inputStyles.label, styles.fieldLabel, inline && styles.inlineLabel]}>
          {label}
        </T>
        <TextInput
          ref={input}
          {...describe}
          accessibilityLabel={label}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={p.muted}
          selectionColor={p.input.accent}
          multiline={multiline}
          keyboardType={numeric ? 'number-pad' : 'default'}
          inputMode={numeric ? 'numeric' : 'text'}
          secureTextEntry={secure}
          {...(plain || secure ? { autoCapitalize: 'none' as const, autoCorrect: false, spellCheck: false, autoComplete: 'off' as const } : {})}
          {...focusHandlers}
          style={[
            inputStyles.frame,
            styles.input,
            inline && styles.inlineInput,
            multiline && styles.multilineInput,
            frame,
            inputStyles.ownFocusOutline,
            highlighted && { paddingHorizontal: (inline ? space.sm : space.lg) - 1, ...(multiline && { paddingTop: space.md - 1 }) },
            { color: p.ink },
          ]}
        />
      </View>
      {error ? (
        <View nativeID={errorId}>
          <T kind="small" color={p.roseInk}>{error}</T>
        </View>
      ) : hint ? (
        <T kind="small">{hint}</T>
      ) : null}
    </View>
  );
}

/** A search box with a magnifier and a clear button. Escape clears it (web). */
export function SearchField({ label, value, onChangeText, onSubmit, onEscape, autoFocus, returnKeyType = 'search' }: {
  label: string;
  value: string;
  onChangeText: (s: string) => void;
  onSubmit?: () => void;
  onEscape?: () => void;
  autoFocus?: boolean;
  returnKeyType?: 'search' | 'done';
}) {
  const { palette: p, focusHandlers, frame, highlighted } = useInputFrame();
  return (
    <View style={[inputStyles.frame, styles.search, frame, highlighted && { paddingHorizontal: space.md - 1 }]}>
      <Ionicons name="search" size={18} color={p.muted} aria-hidden />
      <TextInput
        accessibilityLabel={label}
        placeholder={label}
        placeholderTextColor={p.muted}
        value={value}
        onChangeText={onChangeText}
        autoFocus={autoFocus}
        autoCorrect={false}
        returnKeyType={returnKeyType}
        onSubmitEditing={onSubmit}
        {...focusHandlers}
        onKeyPress={(e) => {
          if (e.nativeEvent.key === 'Escape') {
            if (onEscape) onEscape();
            else onChangeText('');
          }
        }}
        style={[styles.searchInput, inputStyles.ownFocusOutline, { color: p.ink }]}
      />
      {value !== '' && (
        <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => onChangeText('')} hitSlop={10} style={styles.searchClear}>
          <Ionicons name="close-circle" size={18} color={p.muted} />
        </Pressable>
      )}
    </View>
  );
}

// ---------------------------------------------------------------- display

export function ProgressBar({ ratio, color, height = 10, track }: { ratio: number; color?: string; height?: number; track?: string }) {
  const p = usePalette();
  const pct = Math.max(0, Math.min(1, ratio)) * 100;
  return (
    <View
      accessibilityRole="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      style={{ height, borderRadius: height, backgroundColor: track ?? p.track, overflow: 'hidden' }}>
      <View style={{ width: `${pct}%`, height: '100%', backgroundColor: color ?? p.forestBright, borderRadius: height }} />
    </View>
  );
}

export type ChipTone = 'due' | 'done' | 'weekly' | 'coins' | 'demo' | 'overdue' | 'neutral' | 'plain';

export function chipColors(p: Palette, tone: ChipTone): [string, string] {
  return {
    due: [p.peach, p.ink],
    done: [p.mint, p.onMint],
    weekly: [p.lavender, p.ink],
    coins: [p.cream, p.goldInk],
    demo: [p.sky, p.ink],
    overdue: [p.rose, p.roseInk],
    neutral: [p.track, p.muted],
    plain: [p.surface, p.ink],
  }[tone] as [string, string];
}

/** Status chip. Colour supports the message; the text always states it (spec §03). */
export function StatusChip({ label, tone = 'neutral', icon }: { label: string; tone?: ChipTone; icon?: IconName }) {
  const p = usePalette();
  const [bg, fg] = chipColors(p, tone);
  return (
    <View style={[styles.status, { backgroundColor: bg }]}>
      {icon && <Ionicons name={icon} size={12} color={fg} />}
      <Text style={[textStyles.meta, { color: fg, fontFamily: font.bold }]}>{label}</Text>
    </View>
  );
}

export function CoinAmount({ amount, prefix = '', size = 18 }: { amount: number; prefix?: string; size?: number }) {
  const p = usePalette();
  return (
    <Row gap={5}>
      <Coin size={size} />
      <Text style={[textStyles.coin, { color: p.goldInk, fontSize: size > 20 ? 18 : 14 }]}>
        {prefix}
        {amount}
      </Text>
    </Row>
  );
}

export function IconTile({ icon, bg, color, size = 44 }: { icon: IconName; bg: string; color: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.32, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={icon} size={size * 0.48} color={color} />
    </View>
  );
}

export function EmptyState({ mood = 'happy', title, body, action }: { mood?: Mood; title: string; body?: string; action?: ReactNode }) {
  const p = usePalette();
  return (
    <View style={[styles.empty, { backgroundColor: p.surface, borderColor: p.border }]}>
      <Mascot mood={mood} size={88} />
      <T kind="h3" style={{ textAlign: 'center' }}>
        {title}
      </T>
      {body && (
        <T kind="muted" style={{ textAlign: 'center', maxWidth: 300 }}>
          {body}
        </T>
      )}
      {action}
    </View>
  );
}

/** Visible "Demo mode" label wherever usage or blocking is simulated (spec §10/§11). */
export function DemoBanner({ compact }: { compact?: boolean }) {
  const p = usePalette();
  return (
    <View accessibilityRole="text" style={[styles.demo, { backgroundColor: p.sky }]}>
      <Ionicons name="flask-outline" size={16} color={p.ink} />
      <Text style={[textStyles.small, { color: p.ink, flex: 1 }]}>
        <Text style={{ fontFamily: font.bold }}>Demo mode</Text>
        {compact ? ' · simulated usage, no real apps are blocked.' : ' · Simulated usage — no real apps on your phone or PC are tracked or blocked.'}
      </Text>
    </View>
  );
}

// ---------------------------------------------------------------- dialog

/**
 * A named dialog over a dimmed page. The backdrop sits beside the dialog, not around it, so screen
 * readers and the Tab key meet the dialog first. On the web, focus starts on the dialog itself.
 */
export function DialogFrame({ label, onClose, backdropStyle, style, children }: {
  label: string;
  onClose: () => void;
  backdropStyle: StyleProp<ViewStyle>;
  style: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const p = usePalette();
  const box = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    // After the modal has noted which control opened it, so closing returns focus there.
    const id = setTimeout(() => (box.current as unknown as HTMLElement | null)?.focus(), 0);
    return () => clearTimeout(id);
  }, []);
  return (
    <View style={backdropStyle}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessible={false} tabIndex={-1} aria-hidden />
      <View
        ref={box}
        role="alertdialog"
        aria-modal
        accessibilityViewIsModal
        aria-label={label}
        tabIndex={-1}
        style={[style, inputStyles.ownFocusOutline, { backgroundColor: p.surface }, softShadow(p)]}>
        {children}
      </View>
    </View>
  );
}

export function ConfirmDialog({
  visible,
  title,
  body,
  confirmLabel,
  cancelLabel = 'Not now',
  onConfirm,
  onCancel,
  kind = 'primary',
  busy,
  children,
  art,
}: {
  visible: boolean;
  title: string;
  body?: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  kind?: ButtonKind;
  busy?: boolean;
  children?: ReactNode;
  art?: ReactNode;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <DialogFrame label={title} onClose={onCancel} backdropStyle={styles.backdrop} style={styles.dialog}>
        {art && <View style={{ alignItems: 'center' }}>{art}</View>}
        <T kind="h2" accessibilityRole="header">{title}</T>
        {body && <T kind="muted">{body}</T>}
        {children}
        <View style={{ gap: space.sm, marginTop: space.sm }}>
          <Button title={busy ? 'Working…' : confirmLabel} kind={kind} onPress={onConfirm} disabled={busy} />
          <Button title={cancelLabel} kind="tertiary" onPress={onCancel} />
        </View>
      </DialogFrame>
    </Modal>
  );
}

// ---------------------------------------------------------------- styles

export const textStyles = StyleSheet.create({
  display: { fontFamily: font.display, fontSize: 30, lineHeight: 36, letterSpacing: -0.2 },
  title: { fontFamily: font.bold, fontSize: 24, lineHeight: 30 },
  h2: { fontFamily: font.bold, fontSize: 20, lineHeight: 26 },
  h3: { fontFamily: font.bold, fontSize: 17, lineHeight: 23 },
  big: { fontFamily: font.display, fontSize: 36, lineHeight: 42, letterSpacing: -0.5, fontVariant: ['tabular-nums'] },
  /** Key figures: minutes, coins, percentages, goal stats. */
  figure: { fontFamily: font.display, fontSize: 24, lineHeight: 30, fontVariant: ['tabular-nums'] },
  figureSmall: { fontFamily: font.display, fontSize: 20, lineHeight: 26, fontVariant: ['tabular-nums'] },
  body: { fontFamily: font.regular, fontSize: 16, lineHeight: 23 },
  bodyStrong: { fontFamily: font.bold, fontSize: 16, lineHeight: 22 },
  muted: { fontFamily: font.regular, fontSize: 15, lineHeight: 21 },
  small: { fontFamily: font.regular, fontSize: 14, lineHeight: 19 },
  meta: { fontFamily: font.regular, fontSize: 13, lineHeight: 18 },
  /** Section heading: sentence case, in the ink colour (was a tracked uppercase eyebrow). */
  eyebrow: { fontFamily: font.bold, fontSize: 15, lineHeight: 20 },
  chip: { fontFamily: font.bold, fontSize: 14 },
  coin: { fontFamily: font.bold, fontVariant: ['tabular-nums'] },
  button: { fontFamily: font.bold, fontSize: 16 },
  buttonSmall: { fontFamily: font.bold, fontSize: 14 },
});

const styles = StyleSheet.create({
  column: { width: '100%', paddingHorizontal: space.lg, paddingTop: space.lg, gap: space.md },
  formFooter: { borderTopWidth: 1, paddingHorizontal: space.lg, paddingVertical: space.sm },
  disclosure: { flexDirection: 'row', alignItems: 'center', minHeight: TOUCH, paddingVertical: space.xs, gap: space.md },
  disclosureInset: { borderWidth: 1, borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm },
  disclosureCard: { borderWidth: 1, borderRadius: radius.md, overflow: 'hidden' },
  disclosureCardHead: { paddingHorizontal: space.md, paddingVertical: space.sm },
  disclosureCardBody: { borderTopWidth: 1, padding: space.md, gap: space.sm },
  underlineTabs: { flexDirection: 'row', borderBottomWidth: 1 },
  underlineTab: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingVertical: space.xs },
  pillTabs: { borderBottomWidth: 0, gap: space.xs },
  pillTab: { minHeight: TOUCH, borderRadius: radius.sm },
  underlineTabFit: { flexBasis: 'auto', paddingHorizontal: space.sm },
  underlineTitle: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.xs },
  underline: { position: 'absolute', left: space.sm, right: space.sm, bottom: -1, height: 3, borderRadius: 2 },
  inlineField: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.xs, borderWidth: 1, borderRadius: radius.md },
  inlineInput: { width: 62, minHeight: TOUCH, paddingHorizontal: space.sm, textAlign: 'center' },
  card: { borderRadius: radius.lg, padding: space.lg, gap: space.sm, borderWidth: 1 },
  heroCard: { borderRadius: radius.xl, padding: space.xl },
  button: {
    minHeight: 50,
    paddingHorizontal: space.lg,
    borderRadius: radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  buttonCompact: { minHeight: TOUCH, paddingHorizontal: space.md, borderRadius: radius.sm },
  iconButton: { width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  chip: { minHeight: 38, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  segmented: { flexDirection: 'row', borderRadius: radius.pill, padding: 4, borderWidth: 1 },
  segment: { flex: 1, flexDirection: 'row', gap: 6, minHeight: TOUCH - 4, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, paddingHorizontal: 6 },
  count: { minWidth: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  search: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: TOUCH + 2, paddingHorizontal: space.md },
  searchInput: { flex: 1, minHeight: TOUCH - 2, fontSize: 16, fontFamily: font.regular },
  searchClear: { padding: 2 },
  fieldStack: { gap: space.sm },
  fieldLabel: { fontFamily: font.bold },
  inlineLabel: { flexShrink: 1 },
  input: { minHeight: 50, paddingHorizontal: space.lg, fontSize: 16, fontFamily: font.regular },
  multilineInput: { minHeight: 88, textAlignVertical: 'top', paddingTop: space.md },
  status: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, alignSelf: 'flex-start' },
  empty: { borderWidth: 1, borderRadius: radius.lg, padding: space.xl, alignItems: 'center', gap: space.sm },
  demo: { flexDirection: 'row', alignItems: 'center', gap: space.sm, borderRadius: radius.md, paddingHorizontal: space.md + 2, paddingVertical: space.md },
  backdrop: { flex: 1, backgroundColor: 'rgba(39,61,53,0.45)', alignItems: 'center', justifyContent: 'center', padding: space.lg },
  dialog: { width: '100%', maxWidth: 380, borderRadius: radius.xl, padding: space.xl, gap: space.md },
});
