# LifeQuest spec addendum A7: an encouraging Today

**Status:** implemented in the web POC (revised 2 Dec 2026).
**Changes:** the Today progress ring, its text, and Sprig's mood from addendum A4 §2. The quest list itself is unchanged.

## 1. Why

With only "3 times a week" quests, an untouched Monday showed **0 of 3** in a rose ring and a sleepy, sad-looking Sprig, although nothing was late. The first revision (1 Dec) went too far the other way: it stopped counting those quests and said "On track · nothing needed today", which sounded like the day was done.

The rule now:
- The day reads as **done only when every quest open today is done**.
- Until then, Today **encourages** you to do them.
- Worry and rose are kept for when something has **actually slipped**.

## 2. Due today and slipped

An open quest in Today's list is **due today** when skipping it today would leave you behind:

| Quest | Due today when |
|---|---|
| Overdue (dated, past its due date) | Always |
| Dated one-off or repeating quest | It is due today |
| Daily quest (including N times a day) | Always |
| N times per week, month or other period, and date-range quests | The logs still to do are at least the days left in the period or range, counting today |
| One-off with no due date | Never |

Example, 3 times a week with nothing logged:
- **Monday to Thursday:** it isn't due yet (3 to do, 4 or more days left).
- **Friday:** it is due (3 to do, 3 days left).
- **Saturday:** it is behind (3 to do, 2 days left).

**Slipped** means any of:
- an overdue quest
- a times-per-period quest that is behind
- a date-range quest that ended unfinished

Main and side quests both count.

## 3. The ring and its text

**What it counts:** every distinct quest of the selected type that is open in today's list or was logged today. A date range that ended unfinished isn't counted, because it waits for "reschedule or delete".

**The text** is "N quests to go today", or "All quests done today" once everything is done. If every quest was logged today but a target is still open (2 of 5 this week), it is "All logged today" and the line below says how many have more to go. The line below shows "X of Y done" and a nudge:

| Situation | Nudge |
|---|---|
| Nothing logged, something slipped | Some are late. Start with those. |
| Nothing logged, nothing late | Pick one and get started. |
| Some logged | Nice start. Keep going! |
| All logged, a target still open | 1 has more to go |
| All done | Well done! |

Today never says you are on track or have time to spare while something is still open.

**Colors:**

| Situation | Ring |
|---|---|
| Everything logged | Green |
| Partly logged | Gold |
| Nothing logged and something slipped | Rose |
| Nothing logged and nothing late | Neutral |

When nothing is open or logged today, the card is hidden.

## 4. Sprig's mood

| Mood | When |
|---|---|
| Concerned | Something slipped and nothing is logged yet today |
| Cheering | Every quest open today is logged |
| Happy | Something to do and nothing late (encouraging), or catching up after a slip |
| Sleepy | Nothing to do today |

## 5. Implementation

- **`src/domain/selectors.ts`:**
  - `neededToday` decides what is due today.
  - `todayProgress` returns `logged`, `total`, `left`, `due` and `slipped`.
  - `companionMood` picks Sprig's mood.
- **`TrailProgress` in `src/ui/today-trail.tsx`:** the ring card. The mood is passed in from `src/app/(tabs)/index.tsx`.
- **Tests:** `tests/today-progress.test.ts`, "Today ring and companion (A7)".
