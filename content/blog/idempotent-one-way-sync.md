---
title: "Designing an idempotent one-way sync from Obsidian"
description: How SupaSync makes "press Full Sync again" a safe answer to any failure, using a local hash map, an upsert key and a strict rule about when state moves. Plus the one place it can still delete something it shouldn't.
path: /blog/idempotent-one-way-sync
published: 2026-02-15T12:00:00.000Z
category: engineering
cover: /blog/idempotent-one-way-sync.png
thumbnail: /blog/thumbnails/idempotent-one-way-sync.png
---

<img src="/blog/idempotent-one-way-sync.png" alt="Idempotent sync: an Obsidian vault pushed to a Supabase notes table, with hashes, upserts and a retry that is always safe">

A sync tool gets judged on its worst moment. The laptop lid closes halfway through, the Wi-Fi drops, Supabase takes longer than 30 seconds to answer, or you hit Cancel because you picked the wrong folder. Whatever state that leaves behind, the next thing you'll do is press Full Sync again. That second press has to be safe.

[SupaSync](https://github.com/aksharahegde/supasync) is an Obsidian plugin I wrote in February 2026 that pushes markdown notes from a vault into a Supabase `notes` table. It's one-way on purpose. The vault is the source of truth, and the table is a copy that other things can query. This post is about the part I cared most about getting right: making the sync idempotent, so running it twice, or running it after a crash, never makes things worse.

It mostly is. There's one path where it isn't, and I'll get to that.

### What gets synced

Each note becomes one row: `path`, `title` (the file's basename), `content`, a `hash` and `updated_at`. Attachments, links and the graph are out of scope. The table has a unique constraint on `(user_id, path)`, and the plugin knows nothing else about the remote side. It never reads rows back.

One correction to my own README while I'm here: it says frontmatter is ignored. The code uploads whatever `vault.read()` returns, and that includes the frontmatter block. If you query `content` downstream, expect the YAML to be there.

### Two keys that make it safe to repeat

Idempotency here comes from two independent keys.

The first is local. The plugin keeps a map of path to SHA-256 hash in its plugin data, next to a `lastFullSync` timestamp:

```ts
export interface LocalSyncState {
	fileHashes: Record<string, string>;
	lastFullSync: string | null;
}
```

A full sync reads every in-scope markdown file, hashes it, and sorts it into one of three buckets. No stored hash means new. A different hash means modified. Same hash means skip. That's what keeps a second run cheap: nothing unchanged is uploaded.

The second key is remote. Every write is an upsert on the table's unique pair:

```ts
this.client.from("notes").upsert(notesWithUser, {
	onConflict: "user_id,path",
});
```

That's what keeps a second run correct. Even if the local map is wrong, empty, or from a different machine, sending the same note twice updates one row instead of creating two.

The two keys do different jobs. The hash map saves work. The upsert key prevents damage. You could delete the hash map entirely and the sync would still be correct, just slower, because every run would re-upload the whole vault. The spec in the repo says the same thing about first-run safety: if local state is lost, a full re-upload is safe because the conflict target prevents duplicates.

### State moves only after the server says yes

The rule that ties it together is about ordering. A note's hash is written to local state only after the batch containing it has been accepted by Supabase:

```ts
const batchResult = await api.upsertNotes(batch, signal);
if (!batchResult.success) {
	result.success = false;
	result.failedPaths.push(...(batchResult.failedPaths ?? []));
} else {
	for (const note of batch) {
		stateManager.setHash(note.path, note.hash);
	}
}
```

If a batch fails, its notes keep their old hash, or no hash at all, so the next run sees them as new or modified and tries again. Deletes follow the same rule. A path is removed from the map only after the remote delete succeeds.

The interesting case is a timeout. Each batch upsert is wrapped in a 30-second timeout, and a timeout counts as a failure. But a timeout doesn't mean the server didn't write the rows. It means the plugin stopped waiting. So the plugin can end up thinking a batch failed when it actually landed.

That's fine, and it's the whole point of the design. The hash isn't updated, the next run sends the same notes again, and the upsert overwrites the rows with identical content. Being wrong in the pessimistic direction costs bandwidth, not correctness.

<img src="/blog/idempotent-one-way-sync-flow.svg" alt="Full sync flow: scan files and hash them, compare with stored hashes into new, modified and unchanged buckets, upsert in batches of 50 on user_id and path, and only on success write the hash back to local state; a failed or timed-out batch leaves state untouched so the next run retries">

*The order that matters: remote write first, local state second. Anything that fails in between gets retried by the next run.*

### Batches, yields and a cancel button

Obsidian plugins run on the same thread as the editor, so a long sync can freeze the app if you're careless. Two small things handle that.

During the scan, the plugin yields to the event loop every eight files with a 10 ms `setTimeout`. Reading and hashing a large vault without that would block the UI for the whole scan. Uploads happen afterwards in batches of 50 notes per request.

Cancellation is an `AbortController` owned by a small `SyncController`, which also refuses to start a second sync while one is running. The signal is checked before the scan, between files, and between batches. It doesn't cancel a request that's already in flight. The Supabase call isn't given the signal, so a batch that's already been sent finishes, and if it succeeds its hashes are saved. Everything after it is skipped.

That turns out to be the right behaviour for this design. Cancelling never leaves local state ahead of the server. At worst it leaves it behind, and the next run catches up. The repo has a test for the pre-aborted case. A signal that's already aborted returns `aborted: true` without touching anything.

### Deletes are inferred, and that's the risky half

Uploads are safe because a wrong guess only causes extra writes. Deletes are different. A wrong guess removes a row.

The plugin has no list of remote rows, so it infers deletions locally. Any path that has a stored hash but wasn't seen during this scan is treated as deleted:

```ts
detectDeletedPaths(currentVaultPaths: string[]): string[] {
	const currentPaths = new Set(currentVaultPaths);
	return this.getAllPaths().filter((p) => !currentPaths.has(p));
}
```

That's simplified from the real method, but the logic is the same. The problem is what "seen" means. In the full sync, a path is added to the seen set only after `vault.read(file)` succeeds:

```ts
try {
	const content = await vault.read(file);
	const hash = computeHash(content);
	const storedHash = stateManager.getHash(file.path);
	currentPaths.add(file.path);
	// ...
} catch (error) {
	result.failedPaths.push(file.path);
}
```

So a note that exists in the vault but throws on read is reported as failed and also missing from the seen set. If it was synced before, the same run deletes it from Supabase. A transient read error becomes a remote delete. It comes back on the next successful run, because its hash was removed too, but the sync just did the one thing a one-way mirror should never do on a failure.

<img src="/blog/idempotent-one-way-sync-deletes.svg" alt="Delete inference: stored hash paths minus paths seen in this scan equals paths to delete. A file that fails to read is never added to the seen set, so it lands in the delete set even though it still exists in the vault">

*Deletes are a set difference. Anything that fails before it's counted as seen looks exactly like a deleted file.*

The fix is one line moved. Add the path to `currentPaths` before the read, so "seen" means "exists in the vault" instead of "read successfully".

A second case is deliberate but worth knowing. If you narrow the sync folders, everything outside the new scope has a stored hash and isn't seen, so the next full sync deletes it remotely. For a mirror of "these folders", that's correct. It still surprised me when I thought it through, and it isn't mentioned anywhere in the settings UI.

### What the tests don't cover

There are three unit test files with around a dozen cases, covering the full sync, the manager and the abort controller. They check that a first sync finds new notes, that a second sync finds nothing to do, and that a pre-aborted signal stops early.

The mock Supabase API always returns success. So the two most important behaviours in this post, "a failed batch keeps its old hash" and "a failed read doesn't become a delete", have no test at all. The first one is correct by reading the code. The second one is wrong, and a test would have caught it. It would take one mock vault whose `read` throws for a path that already has a stored hash, then an assertion that `deleteBatch` was never called with it.

### Where it stands

The README is explicit about the limits. It's one-way, plain text only, and not in the Obsidian community store, so you install it by copying `main.js` and `manifest.json`. Hash state lives in each device's plugin data, so a second device starts with an empty map and re-uploads everything on its first full sync. Thanks to the upsert, that's slow but harmless.

What I'd do next, in order: move that one `currentPaths.add` line, add the failure-path tests, and show a warning before a full sync that's about to delete more than a handful of notes. Inferred deletes deserve a confirmation step even when the logic is right.

Idempotency is easy when every mistake can be retried. The work is in finding the one mistake that can't.
