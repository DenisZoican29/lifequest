# Friends activity design

**Status** · Implemented (3 Dec 2026) and checked end to end with two test accounts on two devices. The design preview is replaced. See **Implementation** at the end.

Friends opens to Activity. Use **Add friend** to look up someone by their unique account name. An accepted request connects both people. Shared activity appears when a connected friend chooses to share a new action.

## Friends page layout

Put **People** and **Add friend** above **Activity**. Keep the **Today** and **This week** filters directly under the Activity heading. The feed is visible as soon as Friends opens. Open sharing controls from **Settings → Friends → Sharing settings**.

**People** opens a management screen with two tabs, **All friends** and **Requests**. Default to All friends. When a request arrives, show **Requests (1)** above Activity so the person can jump straight to that tab. Requests shows Received first, then Sent. After accepting the last incoming request, show the confirmation and a **View friend** action. Back returns to the feed at the same position.

## How people move through Friends

```mermaid
flowchart TD
    A["Today → Friends → Add friend"] --> B["Sign in and choose an account name if needed"]
    B --> C["Search for @alex"]
    C --> D["Send request → Requested"]
    D --> E["Alex opens Requests → Received"]
    E -->|Accept| F["Both see the connection in People"]
    E -->|Decline| G["Close the request"]
    F --> H["A friend shares a new quest completion or milestone"]
    H --> I["Activity refreshes"]
    I --> J["Sprig mentions an event from today"]
    J -->|"Tap the bubble"| I
```

## Screen map

| Screen | What you see and do | What happens next |
|---|---|---|
| **Today** | A Friends icon (people) in the hero’s top bar beside Settings, with a badge counting incoming requests. When there is eligible activity today, a bubble beside Sprig. | The icon opens Friends. The bubble opens the mentioned event. |
| **Friends, signed out** | **Sign in** using the existing account flow. | Resume Friends or Add friend. |
| **Friends, no connections** | **Add friend** and a short explanation of Activity. Show a direct **Requests** shortcut when there are incoming requests. | Open search or jump to Requests in People. |
| **Choose account name** | An @ field, availability feedback, and **Save and continue**. | Save once and continue to search. Existing users see this step the first time they add a friend. |
| **Add friend** | **Your account name** with **Copy**, plus a field labeled **Search by account name**. A result shows the avatar, display name, @name, and **Send request**. | Sending keeps you on the same screen and changes the row to **Requested**. If they already sent you a request, show **Review request**. If you are connected, show **View friend**. |
| **Requests** | **Received** shows **Accept** and **Decline**. **Sent** shows pending requests with **Cancel request**. | Accept confirms the connection and moves the person to People. Stay in Requests if more need attention. Declining or canceling clears the pending row. |
| **Friends, connected** | **All friends** and **Add friend** above Activity, with a **Requests** shortcut and count when there are incoming requests. | Open People on All friends, jump directly to Requests, or switch the activity date filter in place. |
| **People** | **All friends** and **Requests** tabs. All friends lists confirmed connections. | Tap a friend for detail. Back restores the feed filter and scroll position. |
| **Friend detail** | Display name, @name, latest shared activity, **Mute activity**, and **Remove friend**. | Mute updates the feed and Sprig. Removing requires confirmation, then returns to People. |
| **Sharing** | Controls for quest completions, goal milestones, and optional quest titles. | **Save** applies the changes. Back with unsaved edits offers **Keep editing** or **Discard**. |

Keep the four existing app tabs. Friends opens from Today. Restore focus to the action that opened a screen when returning to it.

## Unique account names and search

- **Account name.** One unique public name per account, separate from the display name. Display it as `@alex`. Use 3–24 letters, numbers, or underscores. Trim spaces, normalize to lowercase, and accept a leading @ when pasted into search. **Alex** and **alex** are the same name.
- **Claiming a name.** Reserve the normalized name atomically on the server when saving. An availability check is a hint until save succeeds. If the name becomes taken, keep the input and ask the person to choose another. Account names are fixed in the initial release. Store friendships against stable account IDs.
- **Search.** Start with exact account name matching. Show “No account found. Check the spelling and try again” for an empty result. Show the display name and account name together to help the sender verify the person. Label a match for the current account **This is you**.
- **Search results.** Require sign-in and return the public name, display name, avatar, and the relationship to the searching account. Keep email and activity out of results. Rate limit searches and outgoing requests.

## Friend requests and acceptance

1. **Send.** After success, show **Requested** and add the person to **Requests → Sent**. The recipient sees the request in **Received** after refresh. Their existing activity feed stays visible.
2. **Review.** The recipient can accept or decline. The sender can cancel while pending. Declining clears the sender’s pending row without issuing a rejection notification. Apply a cooldown to repeated requests after a decline.
3. **Accept.** Confirm the relationship for both people as one server operation. Keep one pending request per account pair. If both people send at the same time, keep the first request and offer **Review request** to its recipient. A retry resolves to the same relationship. If the request has been canceled, refresh the row and explain that it is no longer pending.
4. **After acceptance.** Both people can find each other in People. If Activity is empty, show “Nothing shared today yet” and make **Sharing** available as an optional action. Sprig gets a message when there is a new eligible shared event from today.

## Sharing, activity, and management

- **Sharing choices.** Each person starts with both event types off. Turning on quest completions enables generic completion messages. **Include quest titles** is a separate choice. Goal milestones use a generic message in the initial release. Previously completed actions stay private when enabling sharing or adding a friend. Turning off an event type hides its earlier events. Turning off quest titles hides titles on earlier events whose completions are still visible.
- **Feed order and filters.** Default to Today when opening from the home screen. Today follows the viewer’s local date. This week runs from Monday through Sunday in the viewer’s time zone, with Today first and earlier days below. Sort newest first within each day. Retain the selected filter and scroll position when returning from someone’s detail. If a day is quiet and earlier activity exists, **See this week** changes the filter in place.
- **Activity rows.** Show the person, the action, the time, and any allowed detail. A **Cheer** button adds or removes the viewer’s cheer. Keep one cheer per viewer per event and restore the previous state if the update fails.
- **Sprig’s bubble.** Use the newest eligible event today and open that exact event in Friends. If the event was removed or the time zone or date changed, open the relevant feed and show a short message if the event is unavailable. Recalculate at local midnight and after refreshing, muting, or removing a friend.
- **Muting and removing.** Mute hides the friend’s activity and Sprig mentions for the current viewer while leaving the relationship in People. Unmute restores eligible activity. Removing ends the connection for both people and hides both sides’ activity from each other on the next authorized read. Reconnecting requires a new friend request and starts a new sharing window.

## Loading and recovery

| Situation | What the person sees or can do |
|---|---|
| First load | Show the Friends header and feed placeholders. Announce loading and replace the placeholders with the actual signed-in state. |
| Returning to the feed | Refresh on entry and when the app returns to the foreground. Preserve the list and scroll position during a refresh. Merge new items at the top without moving the row the person is reading. |
| Offline or refresh fails | Keep the current session’s feed for the current account and label it with the last successful refresh time. If the session has no feed, show the connection problem and **Try again**. Pause Sprig’s bubble when today’s activity cannot be verified. |
| Accept, save, cancel, cheer, or remove fails | Stay on the current surface, preserve the person’s input, and show feedback beside the action. Offer retry after a transient failure. For a request that changed state, use its latest server status. |
| Sign-out or account switch | Clear the visible feed, local friend data, and Sprig’s bubble. Require sign-in before resuming search or requests. |

## Today home screen concept

![Sprig's friend activity speech bubble on Today](images/today-friend-speech-bubble-concept.png)

The home screen is the primary place for the daily friend message. A speech bubble sits beside Sprig in the Trail Journal hero and points toward the mascot. The example is marked **Friend preview** until live sharing exists. Tapping the bubble opens Friends. With real data, show the latest eligible event from today; if there is none, omit the bubble so quest progress has room.

## Friends activity states

These earlier illustrations show the visual style and example screen states. Use the flow above for navigation and actions. The earlier Invite and code actions are visual references. Use Add friend and Requests for the proposed flow.

### Signed out

![Friends signed out state](images/friends-signed-out.png)

### No friends yet

![Friends no friends state](images/friends-no-friends.png)

### Pending request

![Friends pending invite state](images/friends-pending-invite.png)

### Connected, waiting for activity

![Friends connected but waiting for shared activity](images/friends-connected-waiting.png)

### First activity from Alex

![Friends first shared activity after accepting Alex](images/friends-first-activity.png)

### Activity with several friends

![Friends activity screen concept](images/friends-activity-concept.png)

### Quiet today

![Friends quiet today state](images/friends-quiet-today.png)

### Loading

![Friends loading state](images/friends-loading.png)

### Offline with saved activity

![Friends offline state](images/friends-offline.png)

### Refresh error with saved activity

![Friends refresh error state](images/friends-refresh-error.png)

## Placement and visual direction

Keep the four primary tabs. Sprig's speech bubble in the hero and the Friends icon in the hero’s top bar (beside Settings, changed 3 Dec 2026 from a card below the quest list) both open Friends. Use the existing Lato type, forest and mint palette, and rounded cards. Offer Today and This week filters. Each item shows a friend avatar, what they did, any details they chose to share, and the time.

## What goes into the feed

Publish eligible actions that happen after both the connection and the owner’s sharing choice are in place. Show “Alex finished a main quest” when Alex keeps quest titles private. Tapping Alex’s name opens their shared activity and controls to mute or remove them. Each viewer can send one cheer per event.

## Sprig's daily note

When today’s latest eligible event is a quest completion, Sprig can say “Maya finished a quest today!” Keep the wording short and leave titles out of the bubble. This gives each bubble a single event to open, even when several friends have shared something.

## Data boundary for implementation

The current Azure sync API stores one private document per user and explicitly prevents another account from reading it. Friends should use separate server resources for account names, friend requests, mutual relationships, sharing preferences, and a small activity-event projection. Do not fetch or expose another person's sync document. Create an event only after an opted-in action; omit coin balance, screen time, descriptions, and private goal or quest IDs. Check the relationship and the event owner's current sharing choice on every feed read. Removing a friend or turning sharing off removes or hides their events immediately. Use opaque event IDs for deduplication and paginate the feed. Keep a retention period and delete events with account deletion.

## Acceptance walkthroughs

| Start here | Expected result |
|---|---|
| Search for @alex, send a request, and accept on a second device | The row changes to Requested, Alex sees it in Received, and both accounts see one friendship after acceptance. |
| Claim Alex and alex concurrently, search with a pasted @name, and send a duplicate request | One account gets the name, search finds the normalized match, and there is at most one pending request for the pair. |
| Accept while the feed already has activity | The connection confirmation appears and the existing feed keeps its position. |
| Keep sharing off on one account and enable quest completions on the other | A new completion appears to the friend who kept sharing off. Earlier completions and the new quest’s title stay private. |
| See the first shared event, then tap Sprig on Today | Friends opens to the event. After local midnight the old event moves out of Today and the previous bubble disappears. |
| Mute, unmute, revoke sharing, or remove a friend | Feed and bubble reflect the current settings. A reconnect uses a new friend request and a fresh sharing window. |
| Lose connection during a refresh or a request acceptance | A returning viewer can see when the current feed was last refreshed. A failed operation can be retried from the same screen. Signing out clears the session’s activity. |
| Navigate at 320 and 390 pt in light and dark themes with keyboard or screen reader | Request actions and feed controls remain labeled and reachable, touch targets are at least 44 pt, and the bubble’s message is understandable without seeing Sprig. |

## Implementation

**Server.** The Friends API lives in the same Function app as sync, at `/api/social/...` (`api/src/social/`). Every call needs the sign-in token, and other people are only ever addressed by their account name. There are four Cosmos DB containers in the `lifequest` database, kept apart from the private sync documents:

| Container | Partition key | Holds |
|---|---|---|
| `accounts` | `/id` | Account name, display name, sharing choices (with the time each type was turned on), muted friends |
| `names` | `/id` | One document per normalized name. Creating it reserves the name atomically. |
| `pairs` | `/id` | One document per two accounts (`id` = both IDs sorted), so there is at most one pending request and accepting is a single write |
| `events` | `/ownerId` | Shared events: opaque ID, kind, quest type, optional title, time, cheers. Deleted automatically after 30 days. |

**Routes:**

| Area | Route |
|---|---|
| Account | `GET/PUT/DELETE me` |
| Name check | `GET names/{name}` |
| Sharing | `PUT sharing` |
| Search | `GET search?name=` |
| People | `GET people` |
| Requests | `POST requests` · `POST requests/{name}/accept` · `POST requests/{name}/decline` · `DELETE requests/{name}` |
| Friends | `DELETE friends/{name}` |
| Mute | `PUT/DELETE mutes/{name}` |
| Activity | `POST events` · `GET feed?from=` |
| Cheers | `PUT/DELETE events/{name}/{id}/cheer` |

**Rules enforced on every read and write:**
- **Searches:** 30 a minute per account.
- **Requests:** 10 a minute, plus a 7-day cooldown after a decline.
- **Feed reads:** each event is checked against the friendship’s acceptance time and the owner’s current sharing choice. Titles follow the owner’s current choice.

**Tests:** `api/tests/social.test.ts` (24 tests).

**App:**
- **Code:**
  - `src/social/api.ts`: the client
  - `src/social/feed.ts`: day grouping, Sprig’s note, what to share
  - `src/state/friends.ts`: session state, refresh, cheers, sharing
  - `src/ui/friends.tsx`: avatar, activity row, person row, offline notice
- **Screens:** `src/app/friends/` (index, people, add, name, sharing) and `src/app/friend/[name].tsx` (friend detail).
- **Automatic sharing:** new completions are shared about 6 seconds after they happen, when they can no longer be undone, once the matching sharing type is on. The event ID is a hash of the account and the occurrence, so the same completion seen on two devices is stored once.
- **Goal milestones:** a goal marked completed (the app has no separate milestone screen).
- **Delete all data:** also deletes the Friends account, its name, connections and events.

**Tests:** `tests/friends-feed.test.ts`.

**Development:** `http://127.0.0.1:8082/` is registered as a second test origin (redirect URI and API CORS), so two accounts can be signed in at the same time on one PC.
