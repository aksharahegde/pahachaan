---
title: "Moving Nuxt Content from Vercel to Cloudflare Workers and D1"
description: What it took to move this site from Vercel to Cloudflare Workers. A D1 binding, a one-character query fix in 13 files, a geo shim, a WASM image renderer, and config that survives a deploy.
path: /blog/nuxt-content-vercel-to-cloudflare-d1
published: 2026-12-17T12:00:00.000Z
category: engineering
cover: /blog/nuxt-content-vercel-to-cloudflare-d1.png
thumbnail: /blog/thumbnails/nuxt-content-vercel-to-cloudflare-d1.png
---

<img src="/blog/nuxt-content-vercel-to-cloudflare-d1.png" alt="Vercel to Workers: moving a Nuxt Content site to Cloudflare Workers with D1">

On December 6 I merged [#139](https://github.com/aksharahegde/pahachaan/commit/b733b21dfc5ca77655288d05146eae8b11d32b79), which moved akshara.dev from Vercel to Cloudflare Workers. The diff is 21 files, 75 lines added and 18 removed. That's small for a hosting move, and most of it isn't infrastructure. Thirteen of those files got the same one-character change.

This post goes through what the move touched in [pahachaan](https://github.com/aksharahegde/pahachaan), the repo behind this site, and the one part I still can't fully explain.

### What changed

The squash commit lists it:

- a `cloudflare_module` build (`build:cf`, `deploy:cf`) and a D1 binding for Nuxt Content
- content queries changed from `==` to `=`
- visitor geo read from `request.cf`
- `@resvg/resvg-wasm` added for OG images at the edge
- zone routes for akshara.dev and www, plus a DNS import file for subdomains
- Worker vars moved into `wrangler.toml`

Nitro does most of the work. Setting `NITRO_PRESET=cloudflare_module` produces a Worker entry at `.output/server/index.mjs` and static assets in `.output/public`, and `wrangler.toml` points at both. The rest of this post is the parts the preset didn't cover.

<img src="/blog/nuxt-content-vercel-to-cloudflare-d1-map.svg" alt="What #139 touched: the same Nuxt app, with content moving from local SQLite to a D1 binding, geo moving from x-vercel-ip headers to request.cf, OG rendering moving from native resvg to resvg-wasm, and config moving from the Vercel dashboard into wrangler.toml">

*Same app, four seams. Each one was a Vercel or Node assumption that doesn't hold in a Worker.*

### Where the content lives now

Nuxt Content v3 stores your content in SQL. On a Node host it can use a local SQLite file. A Worker has no file system to put one in, so the content database has to be something the Worker can reach. On Cloudflare that's D1.

The config change is two lines, and only applies to Cloudflare builds:

```ts
const isCloudflare = process.env.NITRO_PRESET?.startsWith("cloudflare");

content: {
  ...(isCloudflare ? { database: { type: "d1", bindingName: "DB" } } : {}),
},
```

Local dev and any other preset keep the default. In `wrangler.toml`, a `[[d1_databases]]` block binds a database called `pahachaan` as `DB`.

I never write to D1 myself. Reading `@nuxt/content`'s server code, the first query for a collection checks a checksum row in an info table. If it doesn't match the build, it fetches the compressed SQL dump that the build ships for that collection and imports it into D1. So a deploy with new content refills the database on its first request. There's no migration step to forget. By my reading, the first request after a content change pays for the import, though I haven't timed it.

### The one-character break

Fourteen queries across 13 files used `==`:

```ts
queryCollection("projects").where("status", "==", "active")
```

and the fix in every one was:

```ts
queryCollection("projects").where("status", "=", "active")
```

`==` is valid SQLite, and the query builder passes the operator straight through into the SQL string. But on the server, `queryCollection` doesn't run that SQL directly. It POSTs it to Nuxt Content's own `/__nuxt_content/<collection>/query` endpoint, and that endpoint runs `assertSafeQuery()` on it first. The validator only accepts WHERE clauses that look like something the builder produces, from a fixed list of operators.

The list has `=` and no `==`. The parser checks whether the text after the column name starts with an operator from the list, finds that `==` starts with `=`, and then expects a space. It gets a second `=` instead, so the whole query is rejected with "WHERE clause must match the query builder syntax".

There's a second path that hides this. In the browser, if WebAssembly is available, `queryCollection` loads the content database into sqlite-wasm and runs the SQL locally, with no validator. So the same query can fail during server rendering and work after client-side navigation. That's an unpleasant shape for a bug, because clicking around the site looks fine.

<img src="/blog/nuxt-content-vercel-to-cloudflare-d1-validator.svg" alt="Two paths for the same query: on the server, queryCollection posts SQL to the query endpoint where assertSafeQuery rejects the double-equals operator; in the browser with WebAssembly, the SQL runs in sqlite-wasm with no validator and succeeds">

*Same query, two paths. Only the server path is validated.*

### What I can't explain

The validator with that operator list is in `@nuxt/content` 3.16.2, which the site ran until November 24, and in 3.17.0, which it runs now. I checked both packages. Neither accepts `==`. The server-side `queryCollection` goes through the same endpoint in both.

So by my reading, those queries should have failed on Vercel too. The commit says `==` was "rejected by Nuxt Content's query validator over HTTP", and it was fixed as part of the move. Why it didn't break the Vercel site first, I don't know. I didn't keep the Vercel deployment around to compare, so this stays an open question rather than a finding.

The practical lesson doesn't depend on the answer. Use the operators from the docs, not the ones your database also happens to accept.

### Geo without Vercel's headers

The live visitor globe needs a rough location for each visitor. On Vercel that came from `x-vercel-ip-latitude` and `x-vercel-ip-longitude` headers. Cloudflare puts the same information on [`request.cf`](https://developers.cloudflare.com/workers/runtime-apis/request/#incomingrequestcfproperties) instead.

I didn't rewrite the parser. The endpoint builds a fake header object from `request.cf` when it exists and hands it to the same function:

```ts
// Cloudflare exposes geo on request.cf instead of x-vercel-ip-* headers.
const cf = event.context.cloudflare?.request?.cf;
const headers = cf
  ? { "x-vercel-ip-latitude": cf.latitude, "x-vercel-ip-longitude": cf.longitude }
  : getHeaders(event);
```

It's a shim with Vercel's name on it, and I'm fine with that. Six lines, the parser and its tests stayed untouched, and the site still runs anywhere that sends either.

### OG images on Workers

The site generates Open Graph images per page. The renderer that turns SVG into PNG, resvg, was installed as `@resvg/resvg-js`, a native Node addon. Native addons don't run in a Worker. The move added `@resvg/resvg-wasm`, the WebAssembly build of the same renderer.

I checked the result the simple way. The `og:image` URL on a blog post and on the homepage both return a `200` with an `image/png` body from the Worker. I haven't measured how long a cold render takes.

### Config that survives a deploy

The last commit in the PR is "move Worker vars into wrangler.toml so deploys keep them". By default, `wrangler deploy` treats your config file as the source of truth for plain vars. Anything set only in the dashboard gets removed on the next deploy unless you pass `--keep-vars` ([config reference](https://developers.cloudflare.com/workers/wrangler/configuration/)).

So the site URL, owner name, Studio settings and the rest now live in `[vars]` in a public repo. The one real secret, the Ably API key, is a Worker secret set with `wrangler secret put`. There's a comment above `[vars]` saying so, because the next person to add a key there will be me in a hurry.

Routing uses zone routes, not Workers custom domains. The proxied DNS records for the apex and www stay where they were, and the Worker intercepts `akshara.dev/*` and `www.akshara.dev/*`. The subdomains for other projects are in `docs/cloudflare-dns-import.zone`, ready to import.

### What it cost

- **No deploy on push.** On Vercel, merging to main deployed. Now a deploy is `bun run deploy:cf` from my machine. Pushes to main don't deploy unless Workers Builds is connected, and the repo's AGENTS.md still says exactly that.
- **Values in two places.** `build:cf` sets the site URL, owner name and a few others inline for the build, and `[vars]` sets them again for the running Worker. Change one, remember the other.
- **Vercel leftovers.** The geo shim keeps Vercel's header names, and the repo still carries a dependency pin that exists only for Vercel's `bun install`.

### Next

Get a merge to deploy again, and drop the Vercel-only pin once I'm sure nothing still builds there. The query fix is done. The question of why it waited for this move is still open.

A hosting move mostly changes where things live. This one also showed me a query that had been wrong the whole time.
