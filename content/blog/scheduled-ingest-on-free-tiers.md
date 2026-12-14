---
title: "Scheduled ingest on serverless free tiers"
description: ThreatPkg syncs every 30 minutes on my machine and once a day on Vercel Hobby. What that gap costs when each run has a per-ecosystem cap, and why its in-memory rate limiter only limits per instance.
path: /blog/scheduled-ingest-on-free-tiers
published: 2026-12-14T12:00:00.000Z
category: engineering
cover: /blog/scheduled-ingest-on-free-tiers.png
thumbnail: /blog/thumbnails/scheduled-ingest-on-free-tiers.png
---

<img src="/blog/scheduled-ingest-on-free-tiers.png" alt="free-tier cron: ThreatPkg ingests every 30 minutes locally and once a day on Vercel Hobby, with an in-memory rate limiter per instance">

[ThreatPkg](https://github.com/aksharahegde/threatpkg) is a feed of malicious and compromised packages. A feed is only as useful as its last sync. Run locally, it syncs every 30 minutes. In production on Vercel it syncs once a day, at some point between 06:00 and 06:59 UTC.

Same code, same database, a 48x difference in how often it runs. This post is about where that gap comes from, what it actually costs given how each sync is written, and a second piece of server state that behaves differently once you deploy: the rate limiter.

### Two schedulers for one function

All ingest goes through one function, `runSyncAll()`. It fetches from OSV and GitHub Advisories in parallel, dedupes, deletes rows from retired sources, upserts the rest into Postgres, and stamps each source's `lastSyncedAt`. Three things can call it.

**A Nitro task.** `nuxt.config.ts` turns on experimental tasks and schedules one:

```ts
nitro: {
  experimental: { tasks: true },
  scheduledTasks: { '*/30 * * * *': ['sync-all'] }
}
```

On a long-running server, including `nuxt dev`, Nitro runs `sync-all` every 30 minutes in-process.

**A Vercel cron.** On serverless there's no process sitting around to keep a timer. So `vercel.json` has its own entry:

```json
"crons": [{ "path": "/api/cron/sync", "schedule": "0 6 * * *" }]
```

Vercel calls `GET /api/cron/sync` once a day with `Authorization: Bearer <CRON_SECRET>`. The handler checks that header, also accepting `SYNC_SECRET`, and calls `runSyncAll()`. A route rule gives it `maxDuration: 300`.

**A manual endpoint.** `POST /api/sync` with an `x-sync-secret` header. It returns 503 until `SYNC_SECRET` is set, so a fresh deploy can't be made to sync by strangers.

Nitro's current docs list Vercel as a platform where `scheduledTasks` become native cron jobs. ThreatPkg is on nitropack 2.13, and the 2.x Vercel preset I checked (2.14) has a `crons` type but doesn't generate anything from `scheduledTasks`. So in this repo, the `vercel.json` entry is what actually runs in production. The Nitro schedule only matters off Vercel.

### Why once a day

The README is explicit: daily at 06:00 UTC on Hobby, `*/30 * * * *` on Pro. Vercel's [cron limits](https://vercel.com/docs/cron-jobs/usage-and-pricing) explain both numbers. Hobby cron jobs can only run once per day, and expressions that would run more often "will fail during deployment". Timing is per-hour: a job set for `0 1 * * *` "will trigger anywhere between 1:00 am and 1:59 am".

The 300-second `maxDuration` isn't arbitrary either. Hobby functions on fluid compute default to 300 seconds, and that's also the [maximum](https://vercel.com/docs/functions/configuring-functions/duration). The sync has to fit in five minutes, every time, with no retry until tomorrow.

<img src="/blog/scheduled-ingest-on-free-tiers-schedules.svg" alt="Timeline of one day: locally, 48 sync runs at 30-minute intervals; on Vercel Hobby, one run that fires somewhere between 06:00 and 06:59; below, a note that 15 of the last 31 days of OSV npm data had more than 40 malicious-package updates">

*The same function on two schedules. The cap per run is what turns "less fresh" into "incomplete".*

### What daily actually costs

The obvious cost of daily is staleness. The feed can be up to a day behind, which the navbar is at least honest about: it prints the last sync time, not a vague "live" label ([4506a2e](https://github.com/aksharahegde/threatpkg/commit/4506a2e2)).

The less obvious cost is in the OSV fetcher. For each ecosystem it downloads OSV's `modified_id.csv`, which lists IDs newest first, and walks it:

```ts
const MAX_IDS_PER_ECOSYSTEM = 40
const MAX_IDS_GLOBAL = 200
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
```

It skips anything that isn't a `MAL-*` malicious-package ID, stops at 40 per ecosystem or at 30 days old, and fetches at most 200 records in total. The cap bounds how much work one run can do, which matters with a five-minute ceiling. It also means each run only ever sees the 40 most recently modified `MAL-*` entries per ecosystem.

Run every 30 minutes, that's a sliding window that mostly keeps up. Run once a day, anything beyond the newest 40 that day is skipped. The next day's run starts again from the top of the list, so those entries are never fetched unless OSV modifies them again.

How often does that happen? I counted from the public npm CSV on December 14. Over the 31 UTC days from November 13 to December 13, 2026, 15 days had more than 40 `MAL-*` rows. The busiest had 1,181.

Two caveats on that number. These are modifications, not all brand-new reports. An entry can be re-modified, and some of those rows may be IDs ThreatPkg already has. And I counted only npm. But on roughly half the days in that month, a daily run with a 40-row cap couldn't have seen everything that changed.

The GitHub fetcher reads one page of up to 100 malware advisories per ecosystem per run, so it has more headroom. I haven't checked how often that fills either.

### The rate limiter that forgets

The other piece of state is in `server/middleware/rate-limit.ts`. Every `/api/` request is counted against a bucket keyed by client IP and method, 120 per 60-second window, and the 121st gets a 429 with `Retry-After`:

```ts
const buckets = new Map<string, Bucket>()
```

Locally there's one Nitro process and one `Map`, so 120 means 120.

On Vercel, the `Map` lives in whichever function instance handled the request. Instances don't share memory. A client whose requests land on three instances gets three separate counts. A new instance starts with an empty map. The README's "120 requests per minute per client IP" is true per instance and only roughly true overall.

<img src="/blog/scheduled-ingest-on-free-tiers-rate-limit.svg" alt="A client's requests routed to three function instances, each with its own in-memory bucket map: one at the limit returning 429, one nearly empty, one new and empty; Postgres is shared by all instances but not used for limits">

*Each instance keeps its own count. The shared database sits right there, unused for this.*

It's not useless. With fluid compute, Vercel reuses instances and runs several invocations in one, so a burst from one client often hits the same `Map`. That catches a careless script. It doesn't stop anyone determined to get past it.

A few smaller details in the same file:

- **The key includes the method.** GET and POST from the same IP are counted separately, so the combined ceiling is 240 a minute.
- **Cleanup is lazy.** Expired buckets are only swept once the map holds more than 10,000 keys.
- **The client IP comes from `X-Forwarded-For`.** That's set by the platform on Vercel. Behind a different proxy, check what it puts there before trusting it.

### What I'd change

For the limiter, the fix is to move the count somewhere all instances share. ThreatPkg already has Postgres, so a table keyed by `(client, window)` and an `INSERT ... ON CONFLICT DO UPDATE SET count = count + 1` would work without a new service. The README already reserves a `REDIS_URL` "for future use", which is the more usual answer. Either way, every API request pays a round trip it doesn't pay today.

For ingest there are two separate problems.

**Completeness.** Store a cursor per ecosystem, the newest `modified` timestamp already processed, and walk the CSV down to that cursor instead of stopping at 40. Then a daily run fetches everything since the last run, and the cap becomes a per-run time budget, not a hard limit on what's ever seen. On a 1,181-row day that may not fit in 300 seconds. With a cursor, the remainder waits for the next run instead of disappearing.

**Frequency.** The manual `POST /api/sync` endpoint already exists and is protected by a secret. Anything that can send an HTTP request on a schedule can call it more often than once a day. A scheduled GitHub Actions workflow in the repo is one option. GitHub doesn't guarantee exact timing for those either, and every call is another five-minute function run on the free tier, so I'd want the cursor first.

### What I never verified

- **Which incidents are actually missing.** The counts above come from OSV's CSV, not from comparing it with ThreatPkg's database.
- **How long a sync takes.** I don't have timings for production runs, so I don't know how close to 300 seconds a full run gets.
- **The other eight ecosystems.** Only npm was counted.
- **Concurrent runs.** Nothing stops the cron and a manual sync from running at once. The upsert logic probably tolerates it. I haven't tested it.

A schedule tells you how often you look. The cap decides how much you see.
