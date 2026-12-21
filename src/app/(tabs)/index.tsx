import { format } from 'date-fns';
import { router, type Href } from 'expo-router';
import { useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { fromLocalDate } from '@/domain/dates';
import { allowanceFor, coinBalance, enabledApps } from '@/domain/economy';
import { companionMood, questBoard, sideQuestWarning, todayProgress } from '@/domain/selectors';
import { sprigNote } from '@/social/feed';
import { useFriends } from '@/state/friends';
import { useStore, useToday } from '@/state/store';
import { useNotBackedUp } from '@/state/sync';
import { Coin } from '@/ui/art';
import {
  Button,
  Card,
  IconTile,
  Ionicons,
  Row,
  Screen,
  StatusChip,
  T,
  UnderlineTabs,
} from '@/ui/components';
import { QuestListCard, QuestRows } from '@/ui/quest-row';
import { SignInNudge } from '@/ui/sync-card';
import { insetFocus, space, usePalette } from '@/ui/theme';
import { TodayTrail } from '@/ui/today-trail';

const QUEST_PREVIEW_LIMIT = 3;
const SIDE_PREVIEW_LIMIT = 2;

type TodayTab = 'main' | 'side';

/**
 * Today (addendum A4 §2): the trail shows progress for the selected quest type. Completed today
 * stays below either list and shows that tab's quest type. The Time Bank summary is shared.
 */
export default function Today() {
  const p = usePalette();
  const s = useStore((st) => st.snapshot);
  const today = useToday();
  const date = fromLocalDate(today);
  const [tab, setTab] = useState<TodayTab>('main');
  const [showCompleted, setShowCompleted] = useState(false);
  const [expandedOn, setExpandedOn] = useState<string>();
  const completedToggle = useRef<ComponentRef<typeof View>>(null);
  const day = allowanceFor(s, today);
  const balance = coinBalance(s.wallet);
  const screenTimeReady = enabledApps(s.apps).length > 0;
  const board = questBoard(s, today, 'today');
  const sideBoard = questBoard(s, today, 'today', 'side');
  const due = [...board.overdue, ...board.todo];
  const sideDue = [...sideBoard.overdue, ...sideBoard.todo];
  // Side quests inside their warning period show up before they're due (e.g. an oil change 2 weeks out).
  const sideSoon = sideBoard.upcoming.filter((i) => i.warning === 'soon');
  // Oldest due first (overdue, then today), then those due soon; with neither, the next upcoming one.
  const sideUrgent = [...sideDue, ...sideSoon];
  const sidePreview = sideUrgent.length > 0 ? sideUrgent.slice(0, SIDE_PREVIEW_LIMIT) : sideBoard.upcoming.slice(0, 1);
  const warning = sideQuestWarning(s, today);
  const warningLabel = warning.level === 'overdue'
    ? `${warning.overdue} overdue`
    : warning.level === 'soon' ? `${warning.soon} due soon` : undefined;
  // Completed today follows the selected tab: main quests under Main, side quests under Side.
  const tabBoard = tab === 'main' ? board : sideBoard;
  const completed = tabBoard.completed;
  const completedCount = tabBoard.doneCount;
  const mainProgress = todayProgress(s, today, 'main', board);
  const sideProgress = todayProgress(s, today, 'side', sideBoard);
  const progress = tab === 'main' ? mainProgress : sideProgress;
  // Sprig follows whether you are on track across both quest types (addendum A7).
  const mood = companionMood([mainProgress, sideProgress]);
  const remaining = due.slice(QUEST_PREVIEW_LIMIT);
  const showMore = expandedOn === today;
  const hasUpcoming = board.upcoming.length > 0;
  const openBank = () => router.push('/bank');
  const planAhead = () => router.push({ pathname: '/quests', params: { view: 'all' } });
  const addQuest = () => router.push('/task-form');
  const addSideQuest = () => router.push({ pathname: '/task-form', params: { type: 'side' } });
  const openSideQuests = () => router.push({ pathname: '/quests', params: { view: 'side' } });
  const emptyTitle = board.doneCount > 0 ? 'All done for today' : hasUpcoming ? 'Nothing due today' : 'Your list is clear';
  const sideDone = sideBoard.doneCount > 0;
  const rowDivider = { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: p.border };
  // Sprig's note: the newest event a friend shared today. Paused while today's activity can't be
  // verified (offline or a failed refresh), and gone when nothing was shared today.
  const friends = useFriends();
  const note = friends.refreshError || !friends.me ? undefined : sprigNote(friends.events, today);
  const requests = friends.people.received.length;
  const notBackedUp = useNotBackedUp();
  // Typed routes list this page as /friends/index; /friends is the same screen.
  const FRIENDS = '/friends' as Href;

  return (
    <Screen tabs>
      <TodayTrail
        title={format(date, 'EEEE')}
        date={`${format(date, 'd MMMM')}${s.settings.dayOffset ? ' · simulated' : ''}`}
        onSettings={() => router.push('/settings')}
        settingsDot={notBackedUp}
        onOpenFriends={() => router.push(FRIENDS)}
        friendRequests={requests}
        progress={progress}
        mood={mood}
        friendMessage={note?.text}
        onFriends={() => note && router.push({ pathname: FRIENDS as '/friends/index', params: { event: note.eventId } })}
        side={tab === 'side'}>
        <UnderlineTabs
          label="Quest type"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'main', label: 'Main quests' },
            {
              value: 'side',
              label: 'Side quests',
              accessibilityLabel: warningLabel ? `Side quests, ${warningLabel}` : undefined,
              trailing: warning.level && <Ionicons name="warning" size={16} color={tab === 'side' ? p.onForest : warning.level === 'overdue' ? p.roseInk : p.goldInk} aria-hidden />,
            },
          ]}
        />
      </TodayTrail>

      {tab === 'main' ? (
        <View style={styles.section}>
          {due.length > 0 ? (
            <>
              <QuestListCard>
                <ActiveHeader side={false} />
                <QuestRows items={due.slice(0, QUEST_PREVIEW_LIMIT)} today={today} divideFirst />
                {remaining.length > 0 && (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      aria-expanded={showMore}
                      onPress={() => setExpandedOn(showMore ? undefined : today)}
                      style={({ pressed }) => [styles.moreQuests, insetFocus(p), rowDivider, pressed && styles.pressed]}>
                      <T kind="bodyStrong" color={p.forest}>
                        {showMore ? 'Show fewer quests' : `Show ${remaining.length} more ${remaining.length === 1 ? 'quest' : 'quests'}`}
                      </T>
                      <Ionicons name={showMore ? 'chevron-up' : 'chevron-down'} size={16} color={p.forest} aria-hidden />
                    </Pressable>
                    {showMore && <QuestRows items={remaining} today={today} divideFirst />}
                  </>
                )}
              </QuestListCard>
            </>
          ) : (
            <Card style={styles.emptyCard}>
              <View style={styles.emptyCopy}>
                <T kind="h2" accessibilityRole="header">{emptyTitle}</T>
                <T kind="small">
                  {hasUpcoming ? 'Your next quests are on the board.' : board.doneCount > 0 ? 'You’ve cleared your list.' : 'Pick something small you can do today.'}
                </T>
              </View>
              <Button
                compact
                title={hasUpcoming ? 'Plan ahead' : 'Add a quest'}
                icon={hasUpcoming ? 'calendar-outline' : 'add'}
                onPress={hasUpcoming ? planAhead : addQuest}
                style={styles.emptyAction}
              />
            </Card>
          )}
        </View>
      ) : (
        <View style={styles.section}>
          {sidePreview.length > 0 ? (
            <QuestListCard>
              <ActiveHeader
                side
                note={sideUrgent.length > 0
                  ? [sideDue.length > 0 && `${sideDue.length} due`, sideSoon.length > 0 && `${sideSoon.length} due soon`].filter(Boolean).join(' · ')
                  : 'Nothing due · next up'}
                trailing={<Button compact kind="ghost" title="See all" accessibilityLabel="See all side quests" onPress={openSideQuests} />}
              />
              <QuestRows items={sidePreview} today={today} divideFirst />
            </QuestListCard>
          ) : (
            <Card style={styles.emptyCard}>
              <View style={styles.emptyCopy}>
                <T kind="h2" accessibilityRole="header">{sideDone ? 'Side quests done for today' : 'No side quests'}</T>
                <T kind="small">{sideDone ? 'You’ve cleared your side quests.' : 'Errands and one-off jobs go here, apart from your goals.'}</T>
              </View>
              <Button compact title="Add a side quest" icon="add" onPress={addSideQuest} style={styles.emptyAction} />
            </Card>
          )}
        </View>
      )}

      <SignInNudge onClosed={() => {
        if (Platform.OS === 'web') (completedToggle.current as unknown as HTMLElement | null)?.focus();
      }} />

      <QuestListCard>
        <Pressable
          ref={completedToggle}
          accessibilityRole="button"
          accessibilityLabel={`Completed today, ${completedCount} ${completedCount === 1 ? 'completion' : 'completions'}`}
          aria-expanded={showCompleted}
          onPress={() => setShowCompleted((open) => !open)}
          style={({ pressed }) => [
            styles.completedToggle,
            insetFocus(p),
            pressed && styles.pressed,
          ]}>
          <T kind="bodyStrong" style={styles.grow}>Completed today</T>
          <T kind="meta">{completedCount}</T>
          <Ionicons name={showCompleted ? 'chevron-up' : 'chevron-down'} size={16} color={p.muted} aria-hidden />
        </Pressable>
        {showCompleted && (
          completed.length > 0 ? (
            <QuestRows items={completed} today={today} divideFirst />
          ) : (
            <T kind="small" style={styles.completedEmpty}>{tab === 'main' ? 'No quests' : 'No side quests'} completed yet today.</T>
          )
        )}
      </QuestListCard>

      <Pressable
        onPress={openBank}
        accessibilityRole="button"
        accessibilityLabel={`Open Time Bank. ${screenTimeReady ? `${day.remainingMinutes} minutes of screen time left.` : 'Screen time setup available.'} ${balance} coins. Demo mode.`}
        style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}>
        <Card style={styles.bankCard}>
          <Row style={styles.bankHeading}>
            <T kind="h3" style={styles.grow}>Time Bank</T>
            <StatusChip tone="demo" icon="flask-outline" label="Demo mode" />
            <Ionicons name="chevron-forward" size={16} color={p.muted} aria-hidden />
          </Row>
          <Row gap={space.md} style={[styles.bankMetrics, { borderTopColor: p.border }]}>
            <Row style={styles.metric}>
              <IconTile icon="time-outline" bg={p.sky} color={p.ink} size={32} />
              <View style={styles.grow}>
                <T kind={screenTimeReady ? 'figureSmall' : 'bodyStrong'}>{screenTimeReady ? `${day.remainingMinutes} min` : 'Set up'}</T>
                <T kind="meta">{screenTimeReady ? 'Screen time left' : 'Screen time'}</T>
              </View>
            </Row>
            <Row style={styles.metric}>
              <Coin size={29} />
              <View style={styles.grow}>
                <T kind="figureSmall">{balance}</T>
                <T kind="meta">Coins</T>
              </View>
            </Row>
          </Row>
          {screenTimeReady && day.blocked && <T kind="small" color={p.forest}>Time used up today · Buy extra time</T>}
        </Card>
      </Pressable>
    </Screen>
  );
}

/** Title and optional deadline context for the selected list. */
function ActiveHeader({ side, note, trailing }: {
  side: boolean;
  note?: string;
  trailing?: ReactNode;
}) {
  return (
    <View style={styles.activeHeader}>
      <View style={styles.grow}>
        <T kind="h3" accessibilityRole="header">{side ? 'Active side quests' : 'Active quests'}</T>
        {note && <T kind="meta">{note}</T>}
      </View>
      {trailing}
    </View>
  );
}

const styles = StyleSheet.create({
  activeHeader: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md },
  section: { gap: space.sm },
  grow: { flex: 1 },
  moreQuests: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm,
    paddingVertical: space.sm, paddingHorizontal: space.md, minHeight: 44,
  },
  emptyCard: { gap: space.md },
  emptyCopy: { gap: space.xs },
  emptyAction: { alignSelf: 'flex-start' },
  completedToggle: { flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingHorizontal: space.md, gap: space.sm },
  completedEmpty: { paddingHorizontal: space.md, paddingBottom: space.md },
  bankCard: { gap: space.sm },
  bankHeading: { flexWrap: 'wrap' },
  bankMetrics: { borderTopWidth: 1, paddingTop: space.md, flexWrap: 'wrap' },
  metric: { flexGrow: 1, flexShrink: 1, flexBasis: 100 },
  pressed: { opacity: 0.72 },
});
