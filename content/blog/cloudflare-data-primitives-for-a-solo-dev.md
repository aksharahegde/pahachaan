---
title: "Cloudflare's 2026 data primitives for a solo developer"
description: Cloudflare's Birthday Week added Workers KV Instant, K2 and Basin next to D1, KV and R2. I went through what each one is for, its limits, and which of them would replace anything in the Nuxt-on-Workers stack behind this site.
path: /blog/cloudflare-data-primitives-for-a-solo-dev
published: 2026-12-07T12:00:00.000Z
category: engineering
cover: /blog/cloudflare-data-primitives-for-a-solo-dev.png
thumbnail: /blog/thumbnails/cloudflare-data-primitives-for-a-solo-dev.png
---

<img src="/blog/cloudflare-data-primitives-for-a-solo-dev.png" alt="Cloudflare data primitives for a solo developer: KV Instant, K2 and Basin next to D1, KV and R2">

Cloudflare's [Birthday Week 2026](https://blog.cloudflare.com/birthday-week-2026-wrap-up/) shipped three data products in one week: Workers KV Instant, K2 and Basin. The announcements are written for teams moving billions of events. This site runs on Workers too, so I wanted the smaller answer: does any of this replace something I already run, or fix something I'm working around?

To answer that, I first had to write down what the site actually stores. It's less than I assumed.

### What this site stores today

[pahachaan](https://github.com/aksharahegde/pahachaan) is a Nuxt app on Cloudflare Workers. Its `wrangler.toml` has two storage bindings:

- **`DB`**, one D1 database. Nuxt Content writes its queryable dump there, because there's no SQLite file on the edge. Every blog post, project and photo listing is a query against it.
- **`ASSETS`**, the static build output. Images, covers and the client bundle.

That's it. No KV namespace, no R2 bucket, no queue. Two other things live outside Cloudflare: page analytics go to Umami, and the live visitor globe runs on Ably.

Two small things in the code are relevant here. The `/api/site-status` route fetches the status from OpenStatus on every request, with no caching at all. And "minimal mode", a switch that the contact section, announcements and project cards check, is a `NUXT_PUBLIC_MINIMAL_MODE` variable in `wrangler.toml`. Flipping it means a new deploy.

Keep those two in mind. They're the only places a new primitive could plausibly help.

### Workers KV Instant

[KV Instant](https://blog.cloudflare.com/workers-kv-instant/) is a new mode for Workers KV, backed by Quicksilver, Cloudflare's internal key-value store. It keeps the KV API. You pick the mode when you create the namespace.

The pitch is read latency. Cloudflare's numbers are a p99 read of 1.62 ms in Instant mode against 287 ms for classic KV, and writes reaching its 300+ locations in 256 ms at p99, against 4.38 s for classic. Those are vendor measurements; I haven't reproduced them. For comparison, classic KV's [docs](https://developers.cloudflare.com/kv/concepts/how-kv-works/) say a write "may take up to 60 seconds or more to be visible in other global network locations".

The limits matter more than the speed:

- **1 MB per namespace**, at most 10,000 keys, keys up to 300 bytes.
- **One write per second per namespace**, because every write goes through a single system of record.
- **No metadata.** `getWithMetadata` always returns `null`, and `list` has no pagination.
- **Pricing flips.** Reads are $0.20 per million, cheaper than classic. Writes are $0.10 each and storage is $100 per MB per month.
- **Private beta.** You sign up and wait.

That makes it a config store, not a cache. Cloudflare says as much: it's for data that's read often and changed rarely, like feature flags.

### K2

[K2](https://blog.cloudflare.com/cloudflare-k2-streams/) is an ordered event log stored on R2. Producers send events through a Worker binding (`env.EVENTS.send(...)`) or HTTP. Consumers poll a subscription over HTTP, get a batch with a five-minute lease, and ack or nack the batch. Several subscriptions on one stream each see every event.

What it isn't is a queue. The post draws the line itself: Queues handle individual units of work, with per-message retries, delays and dead-letter queues. K2 retries whole batches, keeps data for a long time so a consumer can be offline, and has higher produce latency, about 1 second at p99 in this first release. Per-key ordering isn't there yet. It's in public beta on Workers Paid, free during the beta, with announced prices of $0.04/GB produced, $0.04/GB consumed and $0.02/GB-month retained.

### Basin

[Basin](https://blog.cloudflare.com/cloudflare-basin/) is mostly a rename, now GA. Cloudflare Pipelines became Basin Pipelines, R2 Data Catalog became Basin Catalog, and R2 SQL became Basin SQL. Together they ingest events into Apache Iceberg tables on R2 and let you query them with SQL from Wrangler, the API or the dashboard, or from any Iceberg engine like DuckDB. Existing Pipelines and R2 SQL setups keep working.

It's an analytics warehouse without the warehouse. You pay when it ingests, processes or queries, and there's no egress fee.

### Which replaces what

Put next to what's already there, the three new products don't replace D1, classic KV or R2. Each one fills a gap beside them.

<img src="/blog/cloudflare-data-primitives-for-a-solo-dev-map.svg" alt="Map from need to primitive: relational content to D1, cached API responses to classic KV, rarely-changing flags to KV Instant, files and images to R2, per-job background work to Queues, ordered event history with fan-out to K2, SQL over large event data to Basin">

*Each need has one obvious home. The new products sit beside the old ones.*

- **KV Instant vs classic KV.** Instant for small, rarely changed values you want everywhere at once. Classic for caches, larger values and anything written more than once a second.
- **K2 vs Queues.** Queues when each message is a job. K2 when the stream is the record and several readers need it.
- **Basin vs D1.** D1 is your app's database. Basin is where events go when you want to ask questions of them later. A D1 database isn't the place to keep years of raw events, and Basin isn't where you serve a blog post from.

### What I'd actually change here

Applying that to the two spots from earlier:

<img src="/blog/cloudflare-data-primitives-for-a-solo-dev-site.svg" alt="This site's stack: the Worker reads content from D1 and files from ASSETS; candidates are a KV Instant flag for minimal mode and a classic KV cache in front of the OpenStatus call; K2 and Basin have nothing to attach to">

*Where a new binding could attach to this site, and where nothing does.*

**Minimal mode is a real fit for KV Instant.** It's one boolean, read by a handful of components, changed rarely. Today it's a deploy. In a KV Instant namespace, it's a write that's everywhere in well under a second, with nothing to redeploy. The namespace limits don't matter at this size, and one value costs close to nothing to store. The catch is the private beta. Until access opens, a classic KV value with a short `cacheTtl` would do the same job a little slower, and that I could ship today.

**The status proxy wants classic KV, not Instant.** Caching the OpenStatus response for a minute is a write every minute and a TTL, which is exactly what classic KV is for. Instant's selling point, not waiting for a TTL, is the opposite of what a cache needs. Honestly, the Cache API might be enough here and needs no binding at all.

**K2 and Basin have nothing to attach to.** The site doesn't produce an event stream. Page views go to Umami, presence goes to Ably, and neither is something I'd move to save a few dollars. If I ever wanted to own my analytics, Basin Pipelines writing to Iceberg and a weekly Basin SQL query is the shape I'd try. But "I might want to own my analytics" isn't a reason to add infrastructure.

So the answer for this site is one possible flag, one small cache, and two products I'll keep an eye on but won't use. D1 stays where it is.

### What I haven't verified

- **The latency numbers.** Every figure above is Cloudflare's. I don't have KV Instant access, so I can't say what a read from an Indian edge location looks like.
- **Pricing at GA.** KV Instant is in private beta and K2 isn't billed yet. Both price lists could change before general availability.
- **Whether Nuxt's runtime config can read from KV cleanly.** Minimal mode is currently read from public runtime config. Moving it to KV means fetching it in a server route or plugin. I haven't written that, so I don't know yet if it's a ten-line change or something that touches every page.

New primitives are easiest to evaluate when you start from what you store, not from what was announced.
