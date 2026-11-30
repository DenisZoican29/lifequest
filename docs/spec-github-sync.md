# LifeQuest spec addendum A5: Sync with GitHub

**Status:** to be replaced by addendum A6 (`docs/spec-azure-sync.md`, sync with Azure and sign-in). The merge engine described here (§3) stays.

The same quests, goals and coins on every device, with no server of our own. Each device keeps its full local copy (IndexedDB in the browser, SQLite on native) and syncs it with one file, `lifequest.json`, in a private GitHub repo the user owns.

## 1. Setup (once per device)

1. Create a **private** repo on GitHub, for example `lifequest-data`. It must not be the public repo the app is published from.
2. Create a **fine-grained personal access token**:
   - Repository access: *Only select repositories* → that repo.
   - Permissions: *Contents* → *Read and write*.
   - Expiry: the user's choice.
3. In **Settings → Sync**, enter the repo (`owner/name` or a GitHub link) and the token, then press **Connect**.
   - On a fresh install, onboarding has **I use LifeQuest on another device**, which shows the same form. Once the GitHub data arrives, onboarding is skipped.
4. If both GitHub and this device already have data, the app asks first:
   - **Combine both** keeps everything from both.
   - **Use the GitHub copy** replaces this device's data.

The token is stored only on the device, in a separate local database (`lifequest-sync`). It is never part of the synced file.

## 2. When it syncs

- When the app opens.
- About 2 seconds after a change (a burst of edits becomes one save).
- When the app comes back into view, or the browser goes back online.
- Every 2 minutes while the app is visible.
- When the user presses **Sync now**.

A sync reads the file, merges, applies the result on this device, and writes the file back only if the data differs. Each write is a commit, "Sync from iPhone · Safari", so GitHub's history doubles as a backup.

## 3. Merging

Three versions are merged record by record:

- **base**: what this device and GitHub last agreed on.
- **local**: this device now.
- **remote**: GitHub now.

The rules:

- A record changed on one side only takes that side's version. This covers adds and deletes, so deletes stay deleted.
- A record changed differently on both sides:
  - If one side deleted it, the delete wins.
  - Otherwise the newer edit wins (`updatedAt`, then `completedAt`, `selectedAt`, `createdAt`).
- Settings merge field by field. The simulated day (`dayOffset`) is a test control and stays on each device.

After merging, repairs fix what two devices can only get wrong together:

- A quest logged on both devices pays once (one ledger entry per idempotency key) and keeps one open occurrence.
- A quest linked to a goal that was deleted elsewhere stays, without a goal. The deleted goal's checkpoints go too.
- Open occurrences of a quest deleted elsewhere go. Completed ones stay, because they paid coins.
- Each app appears once.

Writes are safe against races:

- A write carries the file's version (sha). If another device saved in between, GitHub refuses the write, and the app reads the newer file and merges again (up to 3 tries).
- The merge is applied inside the app's write queue, so a change made during a sync is never overwritten.

Known limits:

- Spending on two devices while both are offline can take the balance below zero.
- Logging the very same occurrence on both devices counts it once.

## 4. Settings

- **Off**: the connect form, plus a **How to set it up** card with the steps above and links to create the repo and the token.
- **On**:
  - "Synced with owner/repo" and "Last synced … ago", or "Syncing…". An error message appears in rose if a sync failed.
  - **Sync now**.
  - **Disconnect**. The data stays on the device and on GitHub.
- **Erase all data** disconnects first, so the erase stays on this device. The GitHub copy is kept.

Errors say what to fix:

- the token was rejected or has expired
- the token can read but not write
- the repo was not found
- GitHub is rate-limiting requests
- the device is offline
- the file was saved by a newer app version

## 5. Implementation

- `src/sync/merge.ts`: pure merge, repairs, diff and the shared file form.
- `src/sync/github.ts`: the GitHub contents API, base64 UTF-8, error mapping, and raw download for files over 1 MB.
- `src/sync/engine.ts`: the sync loop, connect, disconnect and scheduling.
- `src/sync/sync-storage(.web).ts`: device-only key-value storage for the connection and the base copy.
- `src/state/sync.ts`: wiring to the store, triggers, and the device name.
- `src/ui/sync-card.tsx`: the Settings and onboarding UI.
- The store gained `transact` (apply a merge inside the write queue) and `onLocalChange`.
- Tests:
  - `tests/sync.test.ts`: two devices against a fake GitHub.
  - `tests/github-store.test.ts`: the API client against a fake `fetch`.
