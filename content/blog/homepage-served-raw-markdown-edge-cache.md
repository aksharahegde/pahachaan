---
title: "The day my homepage served raw markdown to everyone"
description: I added Accept-header content negotiation so agents could read my site as markdown. A cache that ignored Accept then served the markdown version to every browser. Here's how it happened and what the fix cost.
path: /blog/homepage-served-raw-markdown-edge-cache
published: 2026-12-15T12:00:00.000Z
category: engineering
cover: /blog/homepage-served-raw-markdown-edge-cache.png
thumbnail: /blog/thumbnails/homepage-served-raw-markdown-edge-cache.png
---

<img src="/blog/homepage-served-raw-markdown-edge-cache.png" alt="Raw markdown: an edge cache that ignored Accept. An agent asks for markdown, the cache keys on the path, and the browser gets markdown">

On September 11, I merged a change that let agents ask for any page on akshara.dev as markdown. Two and a half hours later, I merged the fix. In between, the homepage was serving raw markdown to people opening it in a normal browser.

The commit message for the fix says it plainly:

> the homepage was serving raw markdown to real users in production.

Nothing was down, and no data leaked. My homepage just showed up as a wall of front matter and pound signs for anyone unlucky enough to land on the wrong cached copy. This post is about how one request could do that, and what the fix cost.

### What I'd added

The feature was content negotiation, following [acceptmarkdown.com](https://acceptmarkdown.com). If a client sends `Accept: text/markdown` and ranks it at least as high as `text/html`, it gets the page as markdown. Browsers never ask for markdown, so they keep getting HTML. Agents that do ask get something they can read without parsing a Nuxt app.

It's a small Nitro middleware in [pahachaan](https://github.com/aksharahegde/pahachaan), the repo behind this site. `prefersMarkdown()` parses the `Accept` header and compares q-values, and the middleware either returns early or responds with `text/markdown`. It also set `Vary: Accept` on every page response from the start, because that's the textbook way to tell caches "this URL has more than one representation".

All of that had unit tests. All of it worked. The bug wasn't in any of it.

### The change that made it possible

Before that PR, the homepage, `/uses` and `/resources` were prerendered. A prerendered page is a static file. The server never sees the request, so middleware never runs, so there's nothing to negotiate.

So the same PR switched them over:

```ts
// before
"/": { prerender: true },

// after
"/": { swr: 3600 },
```

Ten route patterns ended up on `swr: 3600`: the homepage, uses, resources, about, contact, privacy, blog, projects and labs. The comment above them explains why: swr, not prerender, "so these pages still pass through server middleware". Render on the server, cache for an hour, revalidate in the background. Middleware runs on every render, so negotiation works.

It does run on every render. The problem is what happens to the response after that.

### How one request poisoned the page

The site was on Vercel at the time. Nitro's Vercel preset doesn't implement `swr` itself. It translates the rule into Vercel ISR, so each of those routes became an ISR function with a one-hour expiration. You can see the mapping in the preset's `deprecateSWR()`, which copies `cache.swr` into `isr`.

Vercel's [ISR docs](https://vercel.com/docs/incremental-static-regeneration) describe the cache entirely in terms of paths: requests to "the same uncached path" are collapsed, and Vercel "knows a path is cacheable before the first request arrives". Request headers never come into it. My own diagnosis in the commit was the same: the cache "does not partition its cache key by the Accept header".

Put those together and the failure is simple:

<img src="/blog/homepage-served-raw-markdown-edge-cache-poison.svg" alt="Sequence: an agent requests / with Accept text/markdown on a cache miss, the function renders markdown, the cache stores it under the path /, then a browser requests / with Accept text/html and receives the cached markdown">

*The cache key was the path. Whichever variant rendered first became the homepage for the next hour.*

1. A request for `/` arrives with `Accept: text/markdown`, and the cache has nothing for `/`.
2. The function runs, the middleware sees the markdown preference, and it returns markdown.
3. The cache stores that response under `/`.
4. A browser requests `/`. The cache has a fresh entry for `/` and serves it. The function never runs, so the middleware never gets a say.

The `Vary: Accept` header was on that response the whole time, and it didn't help. `Vary` is a request to caches, not something you can enforce. A cache that keys on the path alone will store a response that says "this varies by Accept" and then serve it to every Accept header anyway.

That's the part I keep coming back to. I had done the "correct" thing at the HTTP level, and I'd tested the negotiation, but I never tested the two together: one request asking for markdown, then a second asking for HTML, through the real cache.

### The fix

[#125](https://github.com/aksharahegde/pahachaan/commit/31b6f3ecee1638cd4e9f5b0be0cd18410d9fbdca) does two things.

It removes every `swr` rule. `routeRules` in `nuxt.config.ts` is now an empty object with a comment explaining why it has to stay empty. These routes render on every request.

And the middleware tells every shared cache to stay out, for both variants:

```ts
appendHeader(event, "Vary", "Accept");
// Never let a shared/edge cache store these responses: Vercel's edge and ISR
// cache does not partition its cache key by the Accept header, so caching a
// negotiated response here can serve the wrong variant (e.g. markdown) to
// every subsequent visitor regardless of what they asked for.
setHeader(event, "Cache-Control", "private, no-store");
```

Either change alone would probably have been enough on Vercel, since without an ISR rule there's no ISR cache. Both stayed in. The route rules are about Vercel. The header is about any cache, including whatever host comes next, and the site did move to Cloudflare Workers in December. A future me adding `swr` back to make the homepage faster should run into the comment first.

<img src="/blog/homepage-served-raw-markdown-edge-cache-fix.svg" alt="Before and after: before, ten routes on swr 3600 behind a path-keyed cache; after, empty routeRules and Cache-Control private, no-store, so every request reaches the function and negotiation runs">

*Before and after #125. The negotiation code didn't change. Only where responses are allowed to live did.*

### What it cost

This fix isn't free, and I'd rather say so than pretend `no-store` is a best practice.

Every page that goes through the middleware is now rendered per request. No HTML from those routes is cached at the edge. For a personal site the traffic is low enough that I'm fine with it, and the pages are mostly content queries. But I traded the speed of an edge cache for correctness on a feature most visitors never use. The browsers paid for the agents.

### What I'd do instead

If I were starting over, I wouldn't negotiate on the same URL behind a cache I don't control. A few options, roughly in the order I'd try them:

- **A separate URL per variant.** `/uses.md` next to `/uses`. Each URL has exactly one representation, so any cache can store both safely. Negotiation becomes a redirect, not a different body.
- **Put the variant in the cache key yourself.** Normalize `Accept` into something the cache does key on, like a path or an allowed query parameter, before the cache sees the request.
- **Only cache on a layer you've proven honours `Vary`.** Not one you've read about.

Whichever you choose, test the sequence, not the function. Two requests are enough:

```bash
curl -s -H 'Accept: text/markdown' https://your-site.example/ | head -3
curl -sI https://your-site.example/ | grep -i -E '^(content-type|cache-control|vary)'
```

If the second response comes back as `text/markdown`, your cache is keyed on the path.

### What I never pinned down

Vercel has more than one cache layer. Its [CDN cache docs](https://vercel.com/docs/caching/cdn-cache), as they read today, say the CDN "already includes the `Accept` and `Accept-Encoding` headers as part of the cache key by default". Its ISR docs talk only about paths, and ISR sits behind the CDN as durable storage. So my best reading is that the wrong variant lived in the ISR layer, not at the edge in front of it.

That's a reading, not a finding. Nothing in the fix or the commit records which layer served it, and the site isn't on Vercel anymore, so I won't be confirming it now. What I know for certain is the outcome, and that removing `swr` and adding `no-store` stopped it.

### A postscript from a dependency

In October I upgraded to `@nuxtjs/seo` 6 ([#129](https://github.com/aksharahegde/pahachaan/pull/129)), which brought in `nuxt-ai-ready`, a module that also does markdown negotiation. Today a markdown request to `/` on akshara.dev gets a `307` to `/index.md`, a separate URL served as `text/markdown` with a public cache header. That's the separate-URL design from the list above, arriving through a dependency instead of a decision.

It also means the site now has two negotiators, and the HTML response currently carries `Vary: Accept, Accept`. Consolidating them is next.

The negotiation code was fine. It was the cache that never asked who was knocking.
