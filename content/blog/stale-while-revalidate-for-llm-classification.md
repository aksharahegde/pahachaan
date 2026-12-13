---
title: "Stale-while-revalidate for LLM classification"
description: How YuktiMail's smart inboxes return cached LLM matches instantly and re-run classification in the background, with a SQLite column as the lock, and where that simple design leaks.
path: /blog/stale-while-revalidate-for-llm-classification
published: 2027-01-31T12:00:00.000Z
category: ai
cover: /blog/stale-while-revalidate-for-llm-classification.png
thumbnail: /blog/thumbnails/stale-while-revalidate-for-llm-classification.png
---

<img src="/blog/stale-while-revalidate-for-llm-classification.png" alt="Stale-while-revalidate for LLM classification: return cached matches now, re-run a yes or no prompt per thread in the background after 15 minutes">

A smart inbox in [YuktiMail](https://github.com/aksharahegde/ai-email) is a question you ask about every email. "Does this email require me to make a decision?" The app runs that question against your recent threads, one model call per thread, and shows the ones that said yes.

With a local model, that's not something you can do while a page loads. A smart inbox can scan up to 500 threads, and each one is a separate request to the model. So the page can't wait for the answer. It has to show the last answer and fetch a new one behind it.

That's stale-while-revalidate, the HTTP caching idea, applied to LLM output instead of HTTP responses. This post goes through how it's built in YuktiMail, and the places where the simple version leaks.

### What a smart inbox is

Each smart inbox is a row in SQLite with a name, a classification prompt, an optional summarization prompt and a scan scope of 50, 200 or 500 threads. The app seeds four on startup: Waiting for Reply, Decisions, Meetings and Priority. Their prompts are plain questions, like:

> Does this email involve scheduling, confirming, or cancelling a meeting, call, or calendar event?

Matching threads go into a `smart_inbox_results` table with a one-line summary. The page reads from that table.

Everything runs against the local mirror of Gmail, not the Gmail API, so classification never waits on the network. The mirror is its own story, which I wrote up in [the post on History API sync](/blog/incremental-gmail-sync-history-api).

### One small question per thread

The classifier in `server/utils/classify.ts` builds the same short prompt for each thread: the inbox's question, the subject, the sender, and the first 800 characters of the first message. The first message is the one with the lowest timestamp, so the original email, not the latest reply.

Then it asks for a boolean:

```ts
const result = await generateObject({
  model,
  schema: z.object({ matches: z.boolean() }),
  prompt
})
```

`generateObject` from the Vercel AI SDK, with a Zod schema of one field. No parsing "Yes." versus "yes" versus "Yes, because...". If it matches and the inbox has a summarization prompt, a second call with `generateText` writes the summary line. If not, the Gmail snippet is used.

Keeping the input to 800 characters was about cost and speed on small local models. Most emails say what they're about early. It does mean a decision buried at the bottom of a long thread won't be seen, and I haven't measured how often that matters. There's no accuracy evaluation anywhere in the repo.

### Serve what you have, refresh behind it

The endpoint is `GET /api/smart-inbox/[id]/threads`. It does three things in order:

1. Read the cached matches from `smart_inbox_results`.
2. Check whether the inbox is stale. If it is, schedule a classification run with `setImmediate`.
3. Return the cached matches straight away.

Staleness is one small function:

```ts
export function shouldReclassify(item: { classifying: number; lastClassifiedAt: number | null }): boolean {
  if (item.classifying === 1) return false  // already running
  if (!item.lastClassifiedAt) return true   // never classified
  const fifteenMinutesAgo = now() - 15 * 60
  return item.lastClassifiedAt < fifteenMinutesAgo
}
```

Never classified, or classified more than 15 minutes ago, means stale. Already running means leave it alone.

<img src="/blog/stale-while-revalidate-for-llm-classification-flow.svg" alt="Sequence: the page requests threads, the endpoint reads cached results and returns them immediately; if the inbox is older than 15 minutes and not already classifying, setImmediate starts a background run that sets classifying to 1, calls the model once per thread, upserts or deletes results, then releases the lock; the page polls every 2 seconds while classifying is 1">

*The response never waits for the model. The next one sees what the background run wrote.*

While a run is going, the response includes `syncing: true` and a `classifyDone` / `classifyTotal` count, and the page polls every two seconds, showing the done and total counts next to a spinner. When the flag drops, it stops polling.

### A column as a lock

There's no job queue. The inbox row has a `classifying` integer. A run sets it to 1 at the start and sets it back to 0 in a `finally` block, along with `lastClassifiedAt`. `shouldReclassify` won't start a run while it's 1.

For a single-user local app with one process, that's enough most of the time. It's also where most of the problems are.

### Where it leaks

**Check, then set.** The endpoint reads `classifying`, decides, and schedules the run. The run sets `classifying = 1` only when the `setImmediate` callback fires. Two requests landing in that gap both see 0 and both start a run. The window is small. It's not zero.

**The triggering response says it isn't running.** After scheduling, the handler re-reads the row to report the current state. But `setImmediate` hasn't fired yet, so the row still says `classifying = 0`, and the response says `syncing: false`. The page only starts polling when it sees `syncing: true`, so the request that kicks off a run doesn't start the polling. A later fetch does.

**A crash leaves the lock held.** The `finally` block only runs if the process is alive to run it. Stop the dev server in the middle of a run and `classifying` stays 1 in the database. On startup, `db-init.ts` seeds the default inboxes with `onConflictDoNothing()`, so existing rows aren't touched, and `shouldReclassify` returns false for that inbox from then on.

**Failures look fresh.** If the model call throws, the thread is skipped with `catch { continue }`. Its old result, match or not, stays as it was. If Ollama isn't running, every thread fails, and the `finally` block still writes `lastClassifiedAt = now()`. The inbox then reports itself fresh for 15 minutes without anything having been classified.

**Every run starts from zero.** This is the expensive one. The design spec had a third trigger for staleness: threads synced after the last classification. That never got built, so the only clock is 15 minutes. And when a run happens, it re-asks the question for every thread in scope, including the ones nothing has changed on.

It can't do otherwise, because non-matches aren't stored. A thread that answered "no" has its result row deleted. Next time, the code can't tell "classified, didn't match" apart from "never seen", so it asks again.

<img src="/blog/stale-while-revalidate-for-llm-classification-cost.svg" alt="Comparison: today each run makes one model call for every thread in scope, for example 200 calls per inbox with four default inboxes; storing negative results with a classifiedAt timestamp would let a run skip threads that have not changed since they were last classified and only call the model for new or updated threads">

*Today versus storing the "no" answers. Only the second one gets cheaper as the cache warms up.*

With four default inboxes at a scan scope of 200, a full refresh is up to 800 classification calls, plus a summary call for each match. On a local model I'd rather spend those on threads that actually changed.

### What I'd change

- **Take the lock atomically.** `UPDATE smart_inbox_items SET classifying = 1 WHERE id = ? AND classifying = 0`, and only run if it changed a row. That closes the gap and makes the triggering response honest, since the flag is set before it returns.
- **Make the lock a lease.** Store when the run started instead of a 0 or 1, and treat a run older than some limit as dead. Or reset every `classifying` to 0 on boot, which is enough for a single process.
- **Store the "no" answers.** Keep a row per thread with the verdict and `classifiedAt`, and skip threads whose `syncedAt` is older than that. Changing the inbox's prompt already deletes all of its results, so a prompt edit would still force a full run.
- **Only mark it fresh if something worked.** If every call failed, leave `lastClassifiedAt` alone and surface the error.

The pattern itself holds up. Showing the last answer while a slow model works on the next one is the right shape for this kind of feature. The cache just needs to remember the answers that were no.
