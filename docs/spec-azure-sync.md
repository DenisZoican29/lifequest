# LifeQuest spec addendum A6: Sync with Azure

**Status:** implemented for the web (1 Dec 2026). Azure resources and sign-in tenant (§7), the API (§4, deployed by `deploy-api.yml`) and the app side (sign-in, Azure sync, Settings) are done and were checked end to end in Chrome on http://127.0.0.1:8081 with a test account. The iPhone and Android redirect, Google sign-in and storage-key hardening are still open.
**Replaces:** addendum A5 (`docs/spec-github-sync.md`, sync through a private GitHub repo). The GitHub repo + token setup goes. A5's merge engine stays unchanged.
**Hosting:** the app stays on GitHub Pages (https://deniszoican29.github.io/lifequest/). Only the API and the database live in Azure.

## 1. Why

A5 already keeps the same quests, goals and coins on every device, but each device needs a private GitHub repo and a pasted access token. That's fine for a developer and too much for anyone else. A6 keeps the same sync behaviour and replaces the setup with **Sign in**.

What does not change:

- Each device keeps its full local copy (IndexedDB on web, SQLite on native) and works offline.
- When syncs happen (A5 §2), how merging works (A5 §3) and its repairs and known limits.

Changed in A6: a change syncs 2 s after it, but at least every 10 s while changes keep coming, and a change still waiting is synced when the app or tab is left (`pagehide`, `visibilitychange`, app going to the background).

## 2. Architecture

```
App (GitHub Pages, iPhone, Android)
   │  sign in ──────────────►  Microsoft Entra External ID   (accounts: email code; Google later)
   │  HTTPS + access token
   ▼
Azure Functions  /api/data   (checks the token, finds this user's document)
   │  managed identity, no keys
   ▼
Azure Cosmos DB  (one JSON document per user)
```

- The app holds **no secrets**. The sign-in client ID and the API URL are public settings.
- The API never trusts a user ID sent by the app. It takes the ID from the verified token.
- The Function app reaches Cosmos DB through its **managed identity** (Cosmos DB role-based access), so no database key exists to leak.

## 3. Sign-in

| ID | Requirement |
|---|---|
| FR-S1 | Settings → Sync shows **Sign in to sync** with **Continue with email** (a one-time code sent by email). No passwords. **Continue with Google** is added once its Google OAuth client exists (§7). |
| FR-S2 | After signing in, if both the cloud and this device already have data, the app asks first: **Combine both** or **Use the cloud copy** (same as A5). Otherwise it syncs right away. |
| FR-S3 | Onboarding's **I use LifeQuest on another device** shows the same sign-in. Once the cloud data arrives, onboarding is skipped. |
| FR-S4 | When signed in, Settings shows "Synced as name@example.com", "Last synced … ago" or "Syncing…", **Sync now** and **Sign out**. Sign out keeps the data on this device and in the cloud. Below them, **Signed-in devices** lists every device signed in to the account, with **Sign out** for each other device and **Sign out everywhere** (§3a). |
| FR-S5 | If the sign-in expires, sync pauses and Settings shows **Sign in again** in rose. Changes stay on the device and sync after signing in. |
| FR-S6 | One **Delete all data** button (changed 1 Dec 2026, replacing *Erase all data* and *Delete my cloud data*). When signed in it deletes the cloud copy and its history first, signs out, then erases this device. If the cloud can't be reached nothing is deleted and an error says so. When signed out it erases this device only. Other devices still signed in keep their own copy and would upload it again, and the confirm step says so. |
| FR-S7 | *(Merged into FR-S6.)* There is no separate cloud-only delete. The sign-in account itself (email and name in the sign-in tenant) is not deleted by the app. |
| FR-S8 | Signing in stays optional (added 21 Dec 2026). Once a signed-out person has completed quests on **3 different days**, Today shows **Keep your progress safe** below the quest list, with **Create an account** first (most people who see it are new) and **Sign in**. Closing it hides it for **7 days the first time, then 30 days** each time (Safari can clear a site's data after 7 days of use without a visit). After it is closed, the Settings icon on Today keeps a **dot** until the person signs in; Settings starts with Sync, marked **Not backed up**. Signing out hides the card for 30 days, without a dot. The rest is kept on this device only, and *Delete all data* clears it. A sign-in started on Today returns to Today, which shows its errors. |
| FR-S9 | The FR-S2 question and the success message show on whichever screen is open when the sign-in finishes. Answering **Not now** drops the sign-in, says so, and leaves the card on Today. When a signed-in device can no longer save to the account (sign-in expired, or a large removal is waiting), Today says **New progress isn't being backed up** with the way to fix it. Being offline doesn't count. |

- Sign-in uses `expo-auth-session` (OpenID Connect, authorization code flow with PKCE), which works the same on web, iPhone and Android. There is no client secret.
- The Microsoft tokens are used once, to get a LifeQuest pass (§3a), and then dropped. The pass is stored only on the device, in the device-only sync storage (`lifequest-sync`), like A5's token. It is never part of the synced data.
- Public settings (they go in `src/config.ts`; none are secrets):

  | Setting | Value |
  |---|---|
  | Client ID | `3612bcfa-f5ad-4ea7-9837-2fb25ef0b6ce` |
  | Authority | `https://lifequestlogin.ciamlogin.com/146a9cf7-e836-49b9-a062-8807d618194c/v2.0` |
  | Scopes requested | `openid offline_access email api://3612bcfa-f5ad-4ea7-9837-2fb25ef0b6ce/data.readwrite` |

- The app uses the **ID token** only to show who is signed in (email, name). Only the **access token** is sent to the API.
- **Continue with email** always opens the sign-in page (`prompt=login`), even if the sign-in service still remembers someone in this browser, so a first sign-in never quietly connects the wrong account. **Sign in again** (FR-S5) leaves it off and reuses the remembered session when there is one.
- The sign-in service keeps signing in and creating an account apart (a new email on the sign-in page gets "We couldn't find an account"). So the card also has **New here? Create an account**, which opens the service's "Create account" page directly (`prompt=create`).
- **iPhone and Android:** the sign-in opens in the system sign-in sheet and returns to `lifequest://auth`, registered under the app registration's **mobile** platform (90-day refresh tokens). The `src/app/auth.tsx` route is invisible and only steps back, in case Expo Router also opens that link as a page. Testing it needs a development build on a device; Expo Go can't handle the redirect.
- On the web the sign-in opens in a popup. It returns to the site root, where `maybeCompleteAuthSession()` (top of `src/app/_layout.tsx`) hands the result back and closes the popup.
- **How long sign-in lasts:**

  | Token | Lifetime |
  |---|---|
  | Access token | About 60–90 minutes. The app refreshes it silently. |
  | Refresh token on the **web** (single-page app platform) | **24 hours, fixed.** Using it doesn't extend it. |
  | Refresh token in the **iPhone and Android apps** (mobile platform) | 90 days, extended each time it's used. |

  These limits only matter for the one call that swaps the Microsoft token for a LifeQuest pass (§3a). After that, how long someone stays signed in is decided by the pass, the same on the web and in the apps.

### 3a. LifeQuest passes (added 20 Dec 2026)

Before passes, the web app sent the Microsoft access token with every call, so it needed a new email code once a day. Now:

1. After the email sign-in, the app calls `POST /api/session/start` with the Microsoft access token and its device name ("iPhone · Safari").
2. The API checks the token as in §4, makes a **pass**: `lqs_` + 32 random bytes (base64url), and stores a document in the `sessions` container. The document's `id` is the **SHA-256 of the pass**. The pass itself is never stored, so a copy of the database can't be used to sign in.
3. The app keeps the pass and drops the Microsoft tokens. Every `/api/data` and `/api/social` call sends `Authorization: Bearer <pass>`.
4. The API finds the document by the pass's hash and takes the user ID from it.

| Rule | Value |
|---|---|
| A pass not used for | **90 days** stops working. |
| One sign-in lasts at most | **1 year**, however often it is used. Then the email code is needed again. |
| Renewal | The app swaps its pass for a new one (`POST /api/session/renew`) when the pass is a day old. Each renewal starts a new 90 days. The old pass keeps working for **1 hour**, for calls already on their way and other open tabs, then stops. So a copied pass soon goes stale. |
| Sign out | `POST /api/session/end` deletes this device's passes. It always answers `204`, and the app forgets the pass even when offline. |
| Sign out everywhere | `POST /api/session/end-all` deletes every pass of the account. Offline, nothing changes and an error says so. |
| Signed-in devices | `GET /api/session/devices` lists `{ id, device, signedInAt, lastActiveAt, current }`. `DELETE /api/session/devices/<id>` signs one out. `id` is a random device ID, not the pass. |
| Clean-up | Each document has a time to live, so Cosmos DB deletes expired passes on its own. |

- **Microsoft tokens are still accepted** on `/api/data` and `/api/social`, so an app opened before the update keeps working. A sign-in stored the old way is swapped for a pass on first use, without a new email code (if its refresh token still works).
- **Risk:** someone who copies the pass off the device can use the account until it is renewed past its grace hour, signed out, or expires. They can't get the email account or anything outside LifeQuest. The device list and **Sign out everywhere** are the remedy.
- Code: `api/src/sessions.ts`, `api/src/session-handler.ts`, `src/sync/auth.ts`, `src/sync/session-api.ts`, `src/ui/signed-in-devices.tsx`.

## 4. API

One Azure Functions app (Node 24, TypeScript). Every call needs `Authorization: Bearer <pass>` (§3a), or a Microsoft access token. The `/api/session` calls are listed in §3a.

| Call | Does | Answers |
|---|---|---|
| `GET /api/data` | Reads this user's sync data. | `200 { version, data }`, or `404` when there is none yet. |
| `PUT /api/data` | Saves it. Header `If-Match: <version>`, or `If-None-Match: *` for the first save. Body: the A5 sync file (`format`, `version`, `savedAt`, `device`, `data`). | `200 { version }`. `412` if another device saved in between. |
| `DELETE /api/data` | Deletes this user's data and history (FR-S7). | `204`. |

- **Token check** (`api/src/auth.ts`, `jose`): RS256 signature against the tenant's published keys (`…/discovery/v2.0/keys`, cached, fetched again when an unknown key ID appears), plus:
  - `iss` must exactly match the issuer the tenant publishes
  - `aud` must be the client ID
  - `tid` must be the LifeQuest tenant
  - `exp`/`nbf` must be valid (60 s clock tolerance)
  - `scp` must contain `data.readwrite`

  A failed check answers `401`, or `403` when only the scope is missing.
- `version` is Cosmos DB's ETag. It plays the role of GitHub's sha: a stale write is refused, and the app reads the newer copy and merges again (up to 3 tries, as in A5).
- CORS allows `https://deniszoican29.github.io`, `http://localhost:8081` and `http://127.0.0.1:8081`. CORS doesn't protect anything on its own; the token check does.
- The API checks that the body is a LifeQuest sync file and refuses anything over the size limit (§5) with `413`.
- Errors map to the codes the app already shows: `401` → sign in again, `403` → not allowed, `412` → conflict, `413` → too large, `429` → rate limit, `5xx` → server, no answer → offline.

## 5. Data

Cosmos DB, NoSQL API, **free tier** account (shared throughput of 1000 RU/s).

- Database `lifequest`, container `userdata`, partition key `/userId`.
- **Current copy:** one document per user, `id` = `userId` = the token's **`oid` claim** (the user's object ID in the LifeQuest tenant), holding the A5 sync file. `oid` is used instead of `sub` because `sub` differs per app registration, while `oid` stays the same if a second registration is added later (for example a separate native app or an admin tool).
- **History:** at most one copy per hour is also saved as `id` = `history-<savedAt>`, with a 30-day time to live. This replaces the GitHub commit history as a backup. Restoring from it is manual for now (no UI).
- **Size limit:** a Cosmos DB document can be at most 2 MB. The API refuses saves over 1.8 MB and Settings shows "Your data is too large to sync". If real data gets close, the fix is to split the snapshot into one document per collection (quests, occurrences, ledger…). That's not needed for the POC.

## 6. Cost

Expected **€0 a month** at personal scale:

- Cosmos DB free tier (one free-tier account per Azure subscription).
- Azure Functions on the Flex Consumption plan, well inside the free monthly grant (a visible app makes about 30 calls an hour).
- Entra External ID is free for the first 50,000 monthly active users.
- The Function app needs a small storage account (cents a month).

A **budget alert of €5** is set in Cost Management so any surprise is caught early. Prices get checked again when the resources are created.

## 7. Azure resources

All created with the Azure CLI and Microsoft Graph between 25 Nov and 1 Dec 2026, in subscription `zoican-subscription`.

| Resource | Name | Notes |
|---|---|---|
| Resource group | `rg-lifequest` | **Sweden Central**, one region for everything. West Europe was the first choice but refused new Cosmos DB accounts (capacity restriction, 25 Nov 2026). |
| Cosmos DB account | `cosmos-lifequest` | Free tier on, NoSQL API, Session consistency, TLS 1.2, **key login turned off** (`disableLocalAuth`). Database `lifequest` (1000 RU/s shared), container `userdata` (partition key `/userId`, time to live on, set per document). Container `sessions` for passes (§3a): partition key `/id`, time to live on, set per document. |
| Function app | `func-lifequest` | Flex Consumption (FC1), Node 24 (Node 22 support ends April 2027), 512 MB instances, no always-ready instances, system-assigned managed identity. CORS as in §4. Address `https://func-lifequest.azurewebsites.net`. |
| Cosmos DB data role | — | *Cosmos DB Built-in Data Contributor* for the Function app's identity, and for the owner's account (for checking documents while testing). |
| Storage account | `stlifequest` | Required by the Function app. Standard LRS, no public blob access. It currently uses an account key; switch it to the managed identity when deployment is set up. |
| Logs | `log-lifequest`, `appi-lifequest` | Log Analytics workspace (30-day retention, 0.1 GB/day cap) and Application Insights for the Function app. |
| Budget | `lifequest-budget` | €5 a month on `rg-lifequest`. Email at 80% and 100% actual, and at 100% forecast. |
| External ID tenant | `lifequestlogin.onmicrosoft.com` | Display name "LifeQuest", tenant ID `146a9cf7-e836-49b9-a062-8807d618194c`, data stored in Europe. The owner is Global Administrator. Sign-in pages are served at `lifequestlogin.ciamlogin.com`. |
| App registration | `LifeQuest` (in the tenant) | Client ID `3612bcfa-f5ad-4ea7-9837-2fb25ef0b6ce`. Single-page app platform, access tokens v2, `email` added to the ID token. Exposes `api://3612bcfa-…/data.readwrite`. Admin consent is granted tenant-wide for `openid offline_access email profile` and `data.readwrite`, so users never see a consent screen. |
| User flow | "LifeQuest sign-up and sign-in" | Sign-up allowed. Sign-in method: **email one-time code** only. On first sign-up it collects email (verified) and an optional name. Linked to the `LifeQuest` app. |

Redirect URIs: single-page app platform `https://deniszoican29.github.io/lifequest/`, `http://localhost:8081/`, `http://127.0.0.1:8081/`; mobile platform `lifequest://auth` (added 1 Dec 2026), which gives the iPhone and Android apps 90-day refresh tokens (§3).

**Not set up yet:** Google sign-in. It needs an OAuth client in Google Cloud Console, then Google added as a sign-in method in the tenant and in the user flow. The Azure CLI's Graph permissions can't add sign-in methods, so that step is done in the Entra admin center.

## 8. Deploying

- The API lives in the same repo under `api/`, with its own `package.json`.
- A new workflow, `.github/workflows/deploy-api.yml`, runs on pushes to `master` that change `api/`: it installs, runs the API tests, and deploys with `Azure/functions-action`.
- GitHub logs in to Azure with **OpenID Connect**: app registration `github-lifequest-deploy` (client ID `f88c81f0-2c2f-47f4-9b54-999c64c293ae`, main tenant) with a federated credential for subject `repo:DenisZoican29@308850800/lifequest@1466685212:ref:refs/heads/master`. GitHub now pins the owner and repo by numeric ID in that subject; the plain `repo:owner/name:…` form is refused. Its only permission is *Website Contributor* on `func-lifequest`. The repo stores only IDs (`AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`) as GitHub secrets. No password or publish profile.
- Working since 1 Dec 2026: the first automated deploy passed typecheck, the 17 API tests, the build, the Azure login and the deploy.
- The existing Pages workflow stays as it is. The public settings (API URL, Entra client ID and authority) go in `src/config.ts`.

## 9. Moving from A5

A5 was never committed or released, so no user has GitHub sync data to move.

- Remove `src/sync/github.ts`, `tests/github-store.test.ts` and the repo/token form.
- A device with a saved A5 connection treats it as signed out. Its local data stays, and signing in uploads it (Combine both).

## 10. Implementation

- `src/sync/remote.ts` (new): the `RemoteStore` interface, `SyncError` and its codes (moved from `github.ts`, `sha` renamed `version`, `too-large` and `signed-out` added).
- `src/sync/azure.ts` (new): `RemoteStore` for `/api/data`, given a function that returns a fresh access token. It maps HTTP answers to `SyncError` codes.
- `src/sync/auth.ts` (new): sign in, sign out, refresh and store tokens (`expo-auth-session`).
- `src/sync/engine.ts`: the connection becomes the signed-in account (`userId`, email, name) instead of repo + token. `probe` and `connect` run after sign-in. Messages say "cloud" instead of GitHub. Merge, retries and scheduling stay.
- `src/sync/merge.ts`, `src/state/sync.ts` (triggers, polling, device name): unchanged.
- `src/ui/sync-card.tsx`: the sign-in buttons and the signed-in status. Settings' texts change from "your GitHub repo" to "your account". **Delete my cloud data** goes in the danger zone.
- `api/src/functions/data.ts`: the three calls. `api/src/auth.ts`: token checks against the tenant's published keys (`jose`).
- Tests:
  - `tests/sync.test.ts`: two devices against a fake `RemoteStore` (retargeted from the fake GitHub).
  - `tests/azure-store.test.ts`: the client against a fake `fetch` (replaces `github-store.test.ts`).
  - `api/tests/data.test.ts`: a rejected token, `If-Match` conflicts, the size limit, and that user A can never read or overwrite user B.

Order of work:

1. Review this addendum.
2. The user creates an Azure account and runs `az login`; the resources in §7 get created with the Azure CLI, each step confirmed.
3. The API and its tests, deployed and checked with a test account.
4. The app: sign-in, `azure.ts`, UI, and removing GitHub sync.
5. End-to-end check on http://127.0.0.1:8081 with a test account, never the user's own data on localhost.

## 11. Known limits

- From A5: spending on two devices while both are offline can take the balance below zero, and logging the very same occurrence on both devices counts it once.
- **Cold start:** after a quiet period, the first sync can take 1–3 seconds. It runs in the background, so the app never waits for it.
- **Sign-in length:** solved by passes (§3a): 90 days from the last use, at most a year, on the web and in the apps. Before 20 Dec 2026 the web app asked for a new email code about once a day.
- One person's devices only. Sharing between people (a family time bank) is a later addendum, and would turn the per-user document into a per-household one.

## 12. Open decisions

| Decision | Default in this draft |
|---|---|
| Sign-in methods | Google + email one-time code. Apple sign-in becomes required once the iPhone app offers Google sign-in in the App Store. |
| Offline | Kept: offline-first, as in A5. |
| Existing data on this device | Uploaded at first sign-in, with the Combine / Use the cloud copy choice when both sides have data. |
| Azure region | Sweden Central (decided 25 Nov 2026; West Europe refused new Cosmos DB accounts). |
