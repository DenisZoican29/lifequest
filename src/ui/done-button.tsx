import { Pressable, StyleSheet, View } from 'react-native';

import { Ionicons } from './components';
import { tapGuard } from './tap-guard';
import { insetFocus, TOUCH, usePalette } from './theme';

const allowTap = tapGuard(700);
/** The space the button takes at the end of a row. */
export const DONE_WIDTH = TOUCH + 4;

/** The round button at the end of a quest row: finishes the quest, or logs one more. */
export function DoneButton({ label, more, onPress }: {
  /** For screen readers, e.g. "Mark done: Tidy the flat". */
  label: string;
  /** The quest is logged several times: show a plus instead of a tick. */
  more: boolean;
  onPress: () => void;
}) {
  const p = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        if (allowTap()) onPress();
      }}
      style={[styles.target, insetFocus(p)]}>
      {({ pressed }) => (
        <View style={[styles.circle, { borderColor: p.forest, backgroundColor: pressed ? p.forest : 'transparent' }]}>
          <Ionicons name={more ? 'add' : 'checkmark'} size={more ? 19 : 17} color={pressed ? p.onForest : p.forest} />
        </View>
      )}
    </Pressable>
  );
}

/** The same circle, filled: this quest is done. Not a button. */
export function DoneMark() {
  const p = usePalette();
  return (
    <View aria-hidden style={styles.target}>
      <View style={[styles.circle, { borderColor: p.forest, backgroundColor: p.forest }]}>
        <Ionicons name="checkmark" size={17} color={p.onForest} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  target: { width: DONE_WIDTH, minHeight: TOUCH, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  circle: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
});
