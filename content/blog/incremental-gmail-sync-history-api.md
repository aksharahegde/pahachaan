---
title: "Incremental Gmail sync with the History API"
description: How YuktiMail mirrors Gmail into local SQLite with history.list, the history ID comparison bug I fixed, and the pagination gap I only found when reading the code back.
path: /blog/incremental-gmail-sync-history-api
published: 2027-01-30T12:00:00.000Z
category: engineering
cover: /blog/incremental-gmail-sync-history-api.png
thumbnail: /blog/thumbnails/incremental-gmail-sync-history-api.png
---

<img src="/blog/incremental-gmail-sync-history-api.png" alt="Incremental Gmail sync: an initial sync of 200 threads, then history.list replays changes since a saved history ID">

The first version of my Gmail client asked Gmail for everything, every time. Open the inbox, call the API. Open a thread, call it again. It was slow, and it made the AI features awkward, because classifying a hundred threads meant fetching a hundred threads first.

So in March I moved [YuktiMail](https://github.com/aksharahegde/ai-email) to a local mirror. Threads and messages live in a SQLite file at `.data/email.db`, the inbox reads from disk, and a sync engine keeps the file current. The design spec put it in one line: mirror Gmail "into local SQLite using the Gmail History API for incremental updates."

The interesting part is the word "incremental". Fetching 200 threads once is easy. Knowing what changed since then, without fetching them all again, is what the History API is for. This post walks through `server/utils/sync.ts`, a bug I fixed on day one, and a bigger one I didn't notice until I sat down to write this.

### The shape of it

There are two code paths and one key in a `sync_state` table.

<img src="/blog/incremental-gmail-sync-history-api-flow.svg" alt="Flow: if no gmail_history_id is stored, run initial sync of 200 threads and store the highest history ID; otherwise call history.list from the stored ID, refetch changed threads, delete removed messages and save the new ID; a 404 from history.list deletes the stored ID and falls back to initial sync">

*Two paths and one saved number. Everything depends on that number being right.*

If `gmail_history_id` isn't set, run an initial sync. If it is, ask Gmail for every change since that ID and apply them. If Gmail says the ID is too old, throw it away and start over.

The Refresh button calls `GET /api/sync/gmail`, which sets a `gmail_syncing` flag, kicks off the sync in `setImmediate` and returns right away. The page polls a status endpoint until the flag drops, then reloads the thread list.

### Initial sync: 200 threads and a starting point

The initial sync lists the 200 most recent threads, `INITIAL_SYNC_LIMIT = 200`, and fetches each one with `threads.get` and `format: 'full'`. One request at a time. Each thread and its messages get upserted, with message bodies cut at 50,000 characters.

Then it needs a starting point for the next incremental sync. Gmail's [sync guide](https://developers.google.com/workspace/gmail/api/guides/sync) says to store "the historyId of the most recent message". Every thread Gmail returns carries a `historyId`, so the code tracks the highest one it sees and saves that.

The first version didn't. It made an extra `format: 'minimal'` request for the first thread in the list and saved its ID. That was replaced within minutes by tracking the highest ID across all fetched threads, which avoided the extra call. It also introduced the bug.

### The bug: history IDs are strings

Here's the comparison from that commit:

```ts
if (hid && (!latestHistoryId || hid > latestHistoryId)) {
  latestHistoryId = hid
}
```

It looks fine. But the Gmail client returns `historyId` as a string, and `>` on two strings in JavaScript compares them character by character. `"99" > "100"` is `true`, because `9` sorts after `1`. Most IDs in one mailbox have the same number of digits, so this would usually pick the right one, and then occasionally save an older ID than it should.

The fix, in [6fac2d5](https://github.com/aksharahegde/ai-email/commit/6fac2d5), is one line:

```ts
if (hid && (!latestHistoryId || Number(hid) > Number(latestHistoryId))) {
```

`Number()` is fine while IDs stay below 2^53. Past that it would lose precision, and `BigInt` would be the safe choice.

An older starting point wouldn't have lost anything, for what it's worth. It would only replay changes that were already applied, and every write is an upsert. Starting too late is the dangerous direction, which comes up again below.

### Replaying history

Incremental sync calls `history.list` with the saved ID and four history types: `messageAdded`, `messageDeleted`, `labelAdded` and `labelRemoved`.

For added messages and label changes, the code does the same thing: take the `threadId` and refetch the whole thread. That's deliberate. A thread's `unread` flag and labels in my schema are derived from the union of all its messages' labels. Refetching the thread is the simplest way to get those right, and the spec says so. It costs one full fetch per changed thread, so a `processedThreadIds` set makes sure each thread is fetched at most once per sync.

Deleted messages are collected and handled at the end. Each one is removed from `messages`, and if its thread has no messages left in the local DB, the thread row goes too.

Finally, the response's `historyId` is saved as the new starting point.

### When history runs out

History IDs don't last forever. The [`history.list` reference](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.history/list) says an ID "is typically valid for at least a week, but in some rare circumstances may be valid for only a few hours," and that an out-of-date ID "typically returns an `HTTP 404`". The recovery it recommends is a full sync.

That's what the catch block does:

```ts
if (err?.code === 404 || err?.status === 404) {
  // History expired — full re-sync
  db.delete(syncState).where(eq(syncState.key, 'gmail_history_id')).run()
  return runInitialSync(event)
}
```

An earlier version set the key to an empty string instead of deleting it. That happened to work, because the incremental path checks `if (!historyId)` and an empty string is falsy. Deleting the row says what's meant.

### What it doesn't do

Reading the file back for this post, I found a real gap.

**It only reads the first page of history.** `history.list` returns up to 100 records by default, with a `nextPageToken` when there are more. My code never looks at `nextPageToken`. Worse, the `historyId` it saves afterwards is, per the reference, "the ID of the mailbox's current history record". So if more than one page of changes piled up since the last sync, it applies the first page and then saves an ID past all of them. The rest are skipped for good, with no error.

<img src="/blog/incremental-gmail-sync-history-api-pages.svg" alt="Timeline: changes since the saved history ID span three pages; the sync applies page one, ignores pages two and three, then saves the mailbox's current history ID, so the next sync starts after the skipped changes">

*Apply page one, save the current ID, lose pages two and three.*

For a mailbox you refresh often, you'd rarely hit 100 records between syncs. After a few days away, you might. I haven't measured how often that happens.

A few smaller things:

- **The starting point can be too late.** The initial sync saves the highest history ID among the threads it fetched, after fetching them one by one. If a thread that was already fetched changes during the loop, and a thread fetched after it changed even later, the saved ID lands past that first change and it's never replayed. Reading `users.getProfile`, which also returns the mailbox's current history ID, before the loop starts would close that gap, since replaying a few extra changes is harmless.
- **No lock on refresh.** The `gmail_syncing` flag is set but never checked, so two refreshes run two syncs at once.
- **A 404 resync doesn't prune.** It upserts the latest 200 threads, but threads deleted while history was expired stay in the local DB.
- **No batching.** Every thread is its own `threads.get` call. Gmail's sync guide suggests batch requests.

### What I'd change

Read the profile's history ID first and save it only after the initial sync finishes. Loop on `nextPageToken` until it's gone, and save the final response's `historyId` only after every page has been applied. Check the syncing flag before starting.

None of it is complicated. It's the kind of code that works fine in every demo, because a demo never has more than a page of changes.
