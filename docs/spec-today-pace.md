# LifeQuest spec addendum A7: Today follows your pace

**Status:** implemented in the web POC (1 Dec 2026).
**Changes:** the Today progress ring and Sprig's mood from addendum A4 §2. The quest list itself is unchanged.

## 1. Why

With only "3 times a week" quests, Today counted all of them as due every day. An untouched Monday showed **0 of 3** in a rose ring and a sleepy, sad-looking Sprig, although the week had just started and nothing was late. Today should say whether you are on track, not how much of today is ticked off.

## 2. Needed today

An open quest in Today's list is **needed today** when skipping it today would leave you behind:

| Quest | Needed today when |
|---|---|
| Overdue (dated, past its due date) | Always |
| Dated one-off or repeating quest | It is due today |
| Daily quest (including N times a day) | Always |
| N times per week, month or other period, and date-range quests | The logs still to do are at least the days left in the period or range, counting today |
| One-off with no due date | Never; it can wait |

Example: 3 times a week, nothing logged. Monday to Thursday it can wait (3 to do, 4 or more days left). On Friday it becomes needed (3 to do, 3 days left). On Saturday it is behind (3 to do, 2 days left).

Everything else in Today's list is **optional today**. It stays in the list, can be logged as usual, and earns coins as usual.

## 3. The ring

- **Counts:** the distinct quests needed today, plus any quest logged today. Logging an optional quest adds it to the ring as a bonus.
- **Text:** "N quests left for today" or "All quests for today logged", with "X of Y logged today · Z optional" below.
- **Nothing needed but something optional:** the card shows a check and "On track · nothing needed today", with "N quests can wait for another day".
- **Nothing at all:** no card.
- **Colors:**
  - green when everything for today is logged
  - gold while partly done
  - rose only when nothing is logged yet and something has slipped (§4)
  - neutral for an untouched day on track (previously always rose)

## 4. Sprig's mood

**Slipped** means an overdue quest, a times-per-period quest that is behind, or a date-range quest that ended unfinished. Main and side quests both count; an overdue side quest has slipped as much as a main one.

| Mood | When |
|---|---|
| Concerned | Something slipped and nothing is logged yet today |
| Cheering | Everything needed today is logged |
| Happy | On track (whether or not anything is logged yet), or catching up after a slip |
| Sleepy | A rest day: nothing needed today and nothing optional left |

A daily quest not done yet keeps Sprig happy. The day isn't over, and a missed daily leaves no backlog (A4 §4).

## 5. Implementation

- `neededToday`, `todayProgress` (adds `optional` and `slipped`) and `companionMood` in `src/domain/selectors.ts`.
- The ring card is `TrailProgress` in `src/ui/today-trail.tsx`; the mood is passed in from `src/app/(tabs)/index.tsx`.
- Tests: `tests/today-progress.test.ts` ("pace-aware Today (A7)").
