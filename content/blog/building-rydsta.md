---
title: "Parsing a year of rides without a server: building Rydsta"
description: A weekend project to actually use Web Workers. Unzip a ride export, guess its columns, and turn it into a shareable card, all in the browser with nothing uploaded.
path: /blog/building-rydsta
published: 2026-12-14T12:00:00.000Z
category: engineering
cover: /blog/building-rydsta.png
thumbnail: /blog/thumbnails/building-rydsta.png
---

<img src="/blog/building-rydsta.png" alt="Rydsta: a year of rides turned into a shareable card, parsed entirely in the browser">

I wanted a weekend project that would make me actually use Web Workers. Not a demo that sums a big array in the background, but something with real work to move off the main thread: unzipping archives, parsing large CSVs, and figuring out what the columns mean. Ride history exports turned out to be a good fit.

Ride apps will give you your trip history if you ask. Uber's arrives as a zip full of CSVs that nobody opens. So I built **Rydsta**. You drop in the export, and it turns your year into a shareable card with trip totals, a rider archetype, a heatmap of ride days, and an animated route map. All of it runs in your browser. Nothing is uploaded.

This isn't a launch post. Rydsta was a weekend build, from May 30 to June 1, and I'm not working on it anymore. This is about how it works underneath, what went wrong, and what I'd change.

<img src="/blog/building-rydsta-features.jpg" alt="Rydsta landing page: a grid of feature tiles for ride totals, rider archetype, trip map, heatmap, memorable routes and PNG sharing">

*What the card is made of: totals, an archetype, a trip map, a heatmap and a PNG to share.*

### What's actually in the export

Before writing any parsing code, I went through what Uber actually sends. The zip has far more than trips: Eats orders, support tickets, saved home and work locations with coordinates, a `rider_app_analytics` file with GPS pings and carrier details, and your lifetime rating.

Exactly one file matters for a ride story: `Rider/trips_data-0.csv`. It has more than 40 columns, and Rydsta needs about nine of them: start and end time, pickup, dropoff, fare, currency, distance, status and vehicle type. Pickup and dropoff coordinates are extras for the map.

One detail I didn't expect: Uber reports distance as `trip_distance_miles`, even for trips taken entirely in India. One `× 1.60934` later, the numbers make sense.

The export holds much more about you than a stats card needs. That alone was enough reason not to send it anywhere.

### Keeping the main thread free

Rydsta has no backend. There are no accounts, no uploads and no database. It's a Nuxt 4 app served as static pages, and the parsing pipeline is a set of Web Workers:

- **`unzip.worker`** extracts the archive with fflate.
- **`parse-csv.worker`** parses CSVs with PapaParse.
- **`parse-xlsx.worker`** handles spreadsheet exports with SheetJS.
- **`infer-columns.worker`** works out which column means what.

This was the part I came to build. Unzipping, decoding, parsing and column inference all happen in workers, so the heavy lifting stays off the main thread and the UI never blocks. The upload screen keeps animating its progress while a large export is taken apart in the background.

<img src="/blog/building-rydsta-pipeline.svg" alt="Rydsta import pipeline: the export is unzipped and parsed in Web Workers, columns are matched by provider fingerprint or a synonym heuristic, then trips are normalized and deduped on the main thread and rendered as stats, a map and a PNG card">

*The import pipeline. Heavy lifting happens in workers, the main thread only normalizes and renders, and nothing crosses the dashed line.*

Parsed trips live in memory only. Close the tab and they're gone. Privacy here isn't a paragraph on a policy page. There's simply no server holding anything that could leak.

<img src="/blog/building-rydsta-privacy.jpg" alt="Rydsta privacy summary: no uploads, no account, runs entirely in the browser, nothing stored, data used only to generate stats, archetype, maps and heatmaps">

*The privacy model, in one picture.*

### Treating the upload as hostile input

"Runs in the browser" doesn't mean "safe by default". The app still unzips arbitrary archives and parses arbitrary spreadsheets, so I spent a pass hardening it:

- **Zip-bomb guard.** Total uncompressed size is capped at 200 MB, and any entry that compresses at more than 100:1 is rejected.
- **Path traversal.** Empty segments and `..` components are stripped from zip entry paths before anything else sees them.
- **Payload checks in every worker.** Each worker verifies it received an `ArrayBuffer` or `Uint8Array` before touching the data, and rejects any message type it doesn't know.
- **A strict CSP.** `connect-src` only allows OpenFreeMap tile requests, `frame-ancestors` is `'none'`, plus `nosniff` and a referrer policy.

The CSP caused its own problems. I first set it through Nuxt `routeRules`, and it broke static assets. It now lives in `vercel.json` with a pattern that skips `_nuxt` and `_payload`. MapLibre also needs `worker-src blob:`, which you only find out once the map stays blank.

### Guessing what a column means

Every ride app exports differently, and I didn't want one parser per provider. Every file gets normalized into a single canonical `Trip` shape instead, in two layers.

**Provider fingerprints** come first. A fingerprint matches on the path inside the zip, the file name, and a set of required headers, and lists paths to ignore outright, like `Eats/*` and `rider_app_analytics-*`. When the Uber fingerprint matches, the column map is known exactly.

**A synonym heuristic** is the fallback. Each canonical field has a ranked list of likely header names. A pickup column might be called `begintrip_address`, `pickup`, `pick up`, `from` or `source`. Headers are normalized (lowercased, underscores turned into spaces) and scored:

- an exact match scores 1.0
- a substring match in either direction scores 0.85
- ties go to the higher-ranked synonym

If confidence is 0.85 or higher, the trips go straight through. Below that, you get a manual column-mapping step, because I'd rather ask than produce a confident but wrong card.

Then dedupe. Each trip is keyed on `startedAt | pickup | fare`, so dropping the same export twice, or two exports with overlapping years, doesn't count a ride twice. It's a cheap key. Two genuinely different trips with the same start time, pickup and fare would merge into one, and I'm fine with that trade.

### What I never verified

This is the part I want to be upfront about.

The Uber format is documented from a real export, and every test fixture in the repo is an Uber file. The Ola and Rapido sections of `docs/ride-data-format.md` still just say `TBD`. They have no fingerprints, so they rely entirely on the synonym heuristic and, when that isn't confident enough, the manual mapping screen.

So "supports Uber, Ola and Rapido" means two different things. Uber is supported. Ola and Rapido go through a fallback that should work, but I never ran a real export from either through it, and since I've stopped working on Rydsta, I won't be. Treat them as best effort.

### Rider archetypes are three if-statements

The label people screenshot is the simplest code in the repo:

- **Night Owl:** 40% or more of your rides start between 10 PM and 5 AM.
- **Airport Regular:** any pickup or dropoff mentions "airport".
- **Road Warrior:** everyone else.

That's the whole function. It also has an obvious flaw: a single airport trip in a year makes you an Airport Regular. With only three buckets, Road Warrior catches almost everyone else. It caught me.

It's the weakest part of the app. Wrapped-style archetypes aren't really analysis. They're a label you want to share, and three labels aren't enough to feel personal.

### The map was most of the bugs

The data pipeline was predictable. Files in, trips out, all pure functions with unit tests around them.

The map wasn't. It uses MapLibre GL with OpenFreeMap tiles, replays trips city by city, and has a timeline, scrubbing, zoom controls, playback speeds and a night mode. It's the one part of the app with real state, lifecycle and timing, and the commit history shows it:

- a blank map tile right after upload
- the map going blank when scrubbing after a pause
- playback breaking when switching between years
- a loading overlay that stayed on screen after rendering started
- the PNG export cropping out the map entirely

The blank tile had two fixes. The WebGL mount now waits until layout is actually ready, and an SVG route preview renders underneath straight away, so there's always something on screen while MapLibre catches up.

That SVG layer ended up fixing the export too. `html-to-image` doesn't reliably capture a WebGL canvas, so the shareable PNG doesn't try. It draws routes as SVG arcs projected into a 400×400 viewBox instead, capped at 80 arcs. On a busy year, the exported card shows a sample of your routes, not all of them.
### The shareable card

The card itself is a bento grid: trip totals, busiest month, archetype, distance and fare averages, a GitHub-style heatmap of ride days, and the route map. If your export spans several years, you can switch between them. Mine goes back to 2019. You download it as a PNG.

<img src="/blog/building-rydsta-wrapped-2026.jpg" alt="My Rydsta card for 2026: 33 rides, ₹7,102 spent, Road Warrior archetype, 364 km in Bangalore, a trip map, and a ride activity heatmap, with a year switcher from 2019 to 2026">

*My own 2026, run through Rydsta. Pickup and route addresses are blurred.*

A couple of choices came from the PNG, not from taste. I removed the dark mode toggle and locked the app to light mode, so the card looks the same to everyone who sees it. And the project started as "Ride Wrapped", which read like a knockoff of someone else's year-end feature, so I renamed it to Rydsta and kept cab brand names out of the UI.

### What it doesn't do

A few things are rough, and worth knowing before you rely on it:

- **Ola and Rapido are unverified.** See above.
- **Archetypes are coarse.** One airport trip shouldn't define your year.
- **The exported map is a sample.** It's capped at 80 arcs.
- **Nothing persists.** Every visit starts from zero.

### What I'd do differently

The biggest limitation is also the main design decision. Because nothing persists, comparing this year with last year means digging out the export and dropping it in again.

If I rebuilt it, I'd add optional persistence: off by default, enabled only with explicit consent, so people could come back and watch their ride history build up over time. That brings back everything the current version gets to avoid. Storage, retention and deletion all become my problem. For a weekend project about Web Workers, no state was the right call. For something people come back to, it probably isn't.

### Where it stands

Rydsta is live at [rydsta.akshara.dev](https://rydsta.akshara.dev), and the source is on GitHub at [aksharahegde/rydsta](https://github.com/aksharahegde/rydsta) under the MIT license. I'm not actively working on it, but the pipeline is small and the fingerprint format is documented. If you have a real Ola or Rapido export and want to add a fingerprint, that's the most useful PR it could get.

I came for the Web Workers and stayed for the map bugs. That's usually how weekend projects go.
