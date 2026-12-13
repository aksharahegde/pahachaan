---
title: "Vite 8's bundled dev mode: what it is and when to try it"
description: Vite built its dev server on not bundling. Vite 8.1 added an experimental mode that bundles anyway. Here's why, how to turn it on, what it breaks, and why I'm not using it on this site yet.
path: /blog/vite-8-bundled-dev-mode
published: 2027-03-11T12:00:00.000Z
category: engineering
cover: /blog/vite-8-bundled-dev-mode.png
thumbnail: /blog/thumbnails/vite-8-bundled-dev-mode.png
---

<img src="/blog/vite-8-bundled-dev-mode.png" alt="Bundled dev: Vite 8.1's experimental mode that serves bundled chunks in development instead of one request per module">

Open the network tab on a large Vite app in development and count the requests. Every source file is its own request. Every import inside it is another one. On a small app nobody notices. On a big one, a full page reload means the browser asking for thousands of modules, one at a time, before anything renders.

That isn't my complaint. It's how the Vite team describes it in the [Vite 8.1 announcement](https://vite.dev/blog/announcing-vite8-1): "each module is fetched separately, the browser must process a large number of requests", and that overhead gets worse in large apps and behind a network proxy. Their answer is a new experimental option called bundled dev mode. For a tool whose whole pitch was not bundling in development, that's a notable change.

This post covers what the mode is, why it exists now, how to opt in and out, and why I haven't turned it on for this site.

### Why Vite didn't bundle in dev

Vite's dev server was built on native ES modules. The browser asks for `main.ts`, Vite transforms that one file and sends it back, the browser sees its imports and asks for those, and so on. Nothing is bundled ahead of time, so startup doesn't depend on the size of your app. You only pay for the modules the page actually loads.

The 8.1 post calls the unbundled dev server an experiment "to see how far dev server performance could go without bundling". For most apps the answer was: far enough. Startup was fast, HMR was fast, and the request count stayed reasonable.

### Where that stops scaling

The cost moved from the server to the browser. With no bundling, the number of requests on a page load grows with the number of modules. The server can transform each file quickly, but the browser still has to request, receive and evaluate each one, and a proxy in between adds latency to every request.

The other half of the story is Rolldown. [Vite 8](https://vite.dev/blog/announcing-vite8) replaced the old pair (esbuild in dev, Rollup for production) with Rolldown as its single, Rust-based bundler. With a fast bundler available in both places, bundling during development stopped being the slow option it was when Vite started. The Vite 8 post already listed "full bundle mode" under future work, "especially impactful for large projects where the unbundled dev approach hits scaling limits". In 8.1 it shipped as bundled dev mode.

### What bundled dev mode actually does

The [design discussion](https://github.com/vitejs/vite/discussions/22746) is more useful than the announcement here. The short version:

- **It bundles lazily.** On startup it only bundles what's needed to render the page the browser requests, and compiles the rest on demand. It doesn't build your whole app before the first paint.
- **HMR sends patches.** A change HMR can apply produces a patch file, held in memory and sent to the client. A change it can't apply triggers a reload, as before.
- **Paths change.** All chunks are served under `chunks/*`, so served paths no longer mirror your project layout.
- **The dependency optimizer doesn't run.** Pre-bundling dependencies is what unbundled mode needs to keep request counts down. Bundled mode doesn't need it.

<img src="/blog/vite-8-bundled-dev-mode-requests.svg" alt="Comparison: in unbundled dev the browser requests main.ts, then each imported module separately, adding up to hundreds or thousands of requests; in bundled dev the server bundles only what the requested page needs and the browser fetches a few chunks under chunks/*">

*Same page, two ways of serving it. The work moves from many browser requests to one lazy bundling step on the server.*

### The numbers, and whose they are

The 8.1 post reports that on an app loading 10,000 React components, bundled dev mode started about 15x faster and did full page reloads about 10x faster than the unbundled server, with HMR staying instant regardless of app size. It also quotes early testing by the Linear team: cold start rendering up to 3x faster, full reloads about 40% faster, and 10x fewer network requests.

Those are the Vite team's and Linear's numbers, on their apps. I haven't measured either. A 10,000-component test app is close to the worst case for unbundled dev, so I'd expect the gap on a typical app to be smaller.

If you want your own number, the comparison is cheap to run:

1. Start the dev server normally, open the app, and hard-reload with the network tab open. Note the request count and the time until the page is usable.
2. Stop it, start it with `--experimental-bundle`, and do the same.
3. Repeat each a few times, because the first run after a restart includes cache warm-up.

If the request count barely moves, your app wasn't hitting the problem this mode solves.

### Opting in

It's one flag or one line of config:

```bash
vite --experimental-bundle
```

```ts
// vite.config.ts
import { defineConfig } from 'vite'

export default defineConfig({
  experimental: {
    bundledDev: true,
  },
})
```

The CLI flag is the better way to start. Nothing in the repo changes, so you can compare the two modes side by side without a commit.

### What breaks

The announcement is upfront that the mode focuses on the browser side, basic plugins and main features, and that third-party plugins may not work. The design doc is more specific:

- **Plugin hooks behave differently.** Output generation hooks only run for the initial bundle, not for HMR patches. `hotUpdate` and `handleHotUpdate` have no direct equivalent yet.
- **Dev server internals are hard to support.** `ViteDevServer.moduleGraph`, `transformRequest` and `pluginContainer` are listed as difficult in this mode. Plenty of plugins use them.
- **Code that assumes project paths moves.** Because chunks live under `chunks/*`, something like `new URL("./foo.png", import.meta.url)` has to be rewritten.
- **SSR is barely there.** The design doc listed server environments as a later phase with no date. [Vite 8.4](https://vite.dev/blog/announcing-vite8-4) added "highly experimental" bundled dev support for SSR, described as the foundation for meta-frameworks.

That last point decides it for most framework users. The design doc lists React Router, Nuxt, SvelteKit, Astro and Vitest among the projects that depend on the dev server APIs bundled mode can't fully offer yet.

### Why this site isn't trying it

This site is Nuxt, and `nuxt dev` server-renders every page through Vite. That's exactly the part the mode has the least support for. Even setting the flag would mean testing a highly experimental SSR path under a framework that hasn't announced support for it. I'll wait for Nuxt to say it works.

There's also a more boring reason. My experiment budget for Vite this cycle is already spent. In December, a routine dependency bump pulled in Vite 8.4.1, and the Nuxt server build started failing with a Rolldown `INVALID_EXTERNAL_ID` error, because `unctx` was being imported as both external and non-external. The fix in [pahachaan](https://github.com/aksharahegde/pahachaan/commit/6be2cd3ff8b23b3f53039f57bb7419001d57385c) was to pin Vite:

```json
"overrides": {
  "vite": "8.3.8"
}
```

So this site is currently on an older Vite minor than the one that added SSR support for this mode. Turning on an experimental mode while already pinned around a bundler bug is how you end up debugging two problems that look like one.

### Rolling back

The announcement doesn't document a rollback procedure, but there isn't much to roll back. The mode is opt-in, so removing the flag or the `bundledDev` line puts you back on the default unbundled server. That's another reason to start with the CLI flag: rollback is restarting without it.

The rollback you might actually need is a version rollback. If a Vite upgrade breaks your build, as 8.4.1 did for mine, pin the last good version in `overrides` (or `resolutions`, depending on your package manager), write down why in the commit message, and set a reminder to remove it. Pins are cheap to add and easy to forget.

### When I'd try it

<img src="/blog/vite-8-bundled-dev-mode-decision.svg" alt="Decision guide: try bundled dev mode if the app is client-side only, has many modules, uses few third-party plugins, or runs behind a proxy; wait if it relies on SSR through a meta-framework or on plugins that use hotUpdate or the module graph">

*A rough guide. The left column is where the mode was designed to help.*

I'd try it today on a large client-only Vite app with a slow full reload, few third-party plugins, and ideally a proxy in the dev setup. That's the case the mode was built for, and the CLI flag makes the experiment free.

I'd wait on anything that goes through a meta-framework's SSR dev server, or relies on plugins that hook into HMR or the module graph. For those, the useful thing to watch is the [design discussion](https://github.com/vitejs/vite/discussions/22746), not the benchmark numbers.

Vite spent years showing how far you can get without a bundler in dev. Now that the bundler is fast, it's checking whether that was ever the point.
