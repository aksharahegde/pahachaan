---
title: "A search product with zero backend"
description: easynpm searches npm straight from the browser, with no server of its own. Here's what that buys, and what it costs when the API underneath changes and nobody tells your app.
path: /blog/search-ui-with-zero-backend
published: 2027-01-09T12:00:00.000Z
category: engineering
cover: /blog/search-ui-with-zero-backend.png
thumbnail: /blog/thumbnails/search-ui-with-zero-backend.png
---

<img src="/blog/search-ui-with-zero-backend.png" alt="easynpm: a search UI with zero backend, calling the npm registry directly from the browser">

Open [easynpm](https://easynpm.netlify.app) today and search for anything. Every result card carries three little badges: Q 100, P 100, M 100. Quality, popularity, maintenance. `date-fns` gets 100 on all three. So does `date-fns-tz`. So does everything else.

That isn't a rendering bug. The app is showing exactly what the npm registry sends it. The registry just stopped meaning anything by those numbers, and easynpm has no server in the middle that could have noticed.

I built easynpm in July 2023 as a small search UI for npm packages: find a package, read its README in a drawer, copy an install command for npm, yarn, pnpm or bun. It has never had a backend. This post is about what that design gets you, and what it quietly hands to someone else.

<img src="/blog/search-ui-with-zero-backend-results.png" alt="easynpm search results for date-fns: each card shows downloads, dependents, last update, Q 100 P 100 M 100 badges and an exact-pinned npm install command">

*Search results as of December 2026. Every card scores 100 across the board.*

### Two endpoints are the whole backend

The [source](https://github.com/aksharahegde/easynpm) is a SvelteKit app on Netlify, and the data layer is two `fetch` calls.

Search goes to `https://registry.npmjs.com/-/v1/search` from `SearchPanel.svelte`. Typing is debounced by 750 ms, and the advanced filter sliders add `quality`, `popularity` and `maintenance` weights to the query string. Opening a package fetches `https://registry.npmjs.com/<name>` from `PackageDetails.svelte`, which is where the README and dist-tags come from.

That works because the registry answers browsers directly. Both endpoints return `access-control-allow-origin: *`, and search responses carry `cache-control: max-age=300`. You can check it yourself:

```bash
curl -sI -H 'Origin: https://example.com' \
  'https://registry.npmjs.com/-/v1/search?text=svelte&size=3' \
  | grep -i -E '^(access-control-allow-origin|cache-control)'
```

The only server code in the repo is a `sitemap.xml` route that returns a hard-coded XML string. Everything else is static.

<img src="/blog/search-ui-with-zero-backend-flow.svg" alt="Architecture: the browser loads static pages from Netlify, then calls the npm registry directly: search endpoint for result cards, package document for the README drawer. No easynpm server sits between them">

*The whole system. Netlify serves files, the registry serves data, and nothing of mine runs in between.*

### What you get

For a side project, this is close to ideal:

- **Nothing to run.** No server, no database, no API keys, no cold starts.
- **No rate limit of mine to budget.** Each visitor's browser makes its own requests.
- **Always fresh.** There's no index of my own to go stale. If a package was published a minute ago, search shows what the registry shows.
- **The registry keeps adding things.** Search objects now include weekly and monthly downloads, dependents count and an `updated` date. The May 2026 redesign put those on the cards without any new infrastructure.

The cost is that the API contract belongs to npm, and the app has no place to absorb changes to it.

### What you give up: the contract

The Q/P/M badges are the clearest case. In December 2024 npm [announced its simplified search experience](https://github.blog/changelog/2024-12-02-announcing-npms-new-simplified-search-experience-ga), removing the "vague" popularity, quality and maintenance sort options from the website. The public API still returns `score.detail` with all three fields. Ask it today and all three are `1`:

```bash
curl -s 'https://registry.npmjs.com/-/v1/search?text=date&size=20' \
  | jq -c '[.objects[].score.detail] | unique'
# [{"popularity":1,"quality":1,"maintenance":1}]
```

`formatScorePercent()` turns `1` into `100`, so every package scores perfectly.

The awkward part is the timeline. The sliders date from 2023, when those weights changed the ranking. The badges came in the May 2026 redesign, a year and a half after npm's change. Nothing failed, so nothing told me.

The sliders look affected too. Today, `text=react` returns the same top five with `popularity=1` as with `maintenance=1`. The [registry API docs](https://github.com/npm/registry/blob/main/docs/REGISTRY-API.md) still describe these as weights normalized into a unit vector. Inert sliders is my reading of a handful of queries, not anything npm has said.

The page size moved as well. The docs say `size` defaults to 20. Today, a search without `size` returns 250 objects. easynpm never sends `size`, and its "View more" button starts its offset at a hard-coded 20, which was right for the documented default. Against 250 results, the second page starts at item 20 and overlaps 230 packages already on screen, in a list keyed by package name.

<img src="/blog/search-ui-with-zero-backend-drift.svg" alt="Comparison of what easynpm's code assumes against what the npm registry returns today: score detail as real 0 to 1 values versus always 1, default page size 20 versus 250, and load-more offset 20 versus overlapping results">

*Three assumptions that were true when they were written.*

None of this throws. That's the trap with building on someone else's API from the client. A broken endpoint would show up quickly. Changed meaning never does.

### What you give up: the payload

The README drawer fetches the full package document, the packument, because that's where `readme` lives. For small packages that's fine. For `svelte` it's about 4.9 MB of JSON today, because it includes metadata for over a thousand published versions. The drawer uses the README, the description and the dist-tags. The rest gets downloaded and thrown away.

The registry's abbreviated format (`Accept: application/vnd.npm.install-v1+json`) is smaller, about 1.8 MB for the same package, but it's meant for installers and drops the README. A server of my own could fetch once, keep the three fields and cache them. Without one, every drawer open pays the full price on the visitor's connection.

### What you give up: input hygiene

With no server, the browser is the only place to validate, and the search code skips it. The keyword goes into the URL as-is:

```ts
let queryParams = `text=${payload.keyword}`;
```

Search for `a&b` and the registry sees `text=a` plus a stray `b` parameter, then answers with a 400: `The 'text' parameter must be between 2 and 64 characters`. The code doesn't check `res.ok`, so it tries to read `objects` off the error body. There's also no `AbortController`, so if a slow response arrives after a faster, newer one, the older results win. The 750 ms debounce makes that rare, not impossible.

A backend wouldn't fix these by existing. But it's where I would have written that code, and with the browser talking straight to npm, nothing forced me to.

### The install command builder

The part people actually use is small. `buildInstallCommand()` in `src/lib/utils/installCommand.ts` maps each manager to its verb and pins the exact version from the search result:

```ts
const verb = managerVerbs[manager] ?? 'install';
return `${manager} ${verb}${isDevDependency ? ' -D' : ''} ${pkg.name}@${pkg.version}`;
```

So you copy `npm install date-fns@4.4.0`, not `npm install date-fns`. That's a choice, not a default. You install the version you were looking at, not whatever is newest by the time you paste. Whether `package.json` then records `4.4.0` or `^4.4.0` is up to your package manager's save settings, such as npm's `save-exact`, not easynpm.

Two rough edges. The bag, which collects several packages into one command, only offers yarn and npm, and ignores the dev flag. And picking bun copies the right command but isn't remembered, because the stored preference type only knows npm, yarn and pnpm.

### What I'd change

None of this needs a server:

- **Encode the query.** `encodeURIComponent(payload.keyword)`, plus a `res.ok` check and an abort for stale requests.
- **Send `size` explicitly** and advance the offset by what actually came back. Stop trusting the documented default.
- **Drop the Q/P/M badges and sliders,** or replace them with things that still mean something: downloads, dependents, last publish.
- **Check the contract, not the code.** One `curl` against the live search endpoint, asserting that the score details aren't all equal and that page size matches what the code expects, would have caught both changes.

### What I haven't verified

I don't know when the default page size changed. The docs still say 20, and I only have today's response to compare against. I also haven't confirmed that the weight parameters are ignored server-side. The evidence is identical rankings on a few queries. And I don't have usage numbers for easynpm, so I can't say how many people saw a page of perfect scores.

Zero backend meant zero servers to maintain. It also meant nobody was watching the one thing I didn't own.
