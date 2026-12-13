---
title: "Upgrading Nuxt 4.4 to 4.7"
description: This site went from Nuxt 4.4.8 to 4.6.4 in four steps and hasn't taken the last one yet. What each release changed, what actually broke, and how I'd do the jump to 4.7.
path: /blog/upgrading-nuxt-4-4-to-4-7
published: 2027-03-12T12:00:00.000Z
category: engineering
cover: /blog/upgrading-nuxt-4-4-to-4-7.png
thumbnail: /blog/thumbnails/upgrading-nuxt-4-4-to-4-7.png
---

<img src="/blog/upgrading-nuxt-4-4-to-4-7.png" alt="Nuxt 4.4 to 4.7: Vite 8, nuxt/server, security releases and validated runtime config, one minor at a time">

Between August and November 2026, this site went from Nuxt 4.4.8 to 4.6.4 in four commits. None of them were dramatic. Two of the fixes around them were, a little, and neither was caused by Nuxt.

As I write this, the site is still on 4.6.4. Nuxt 4.7 came out on November 23. This post walks through what each minor release changed, what broke when I upgraded [pahachaan](https://github.com/aksharahegde/pahachaan), the repo behind this site, and how I plan to take the last step.

### The path so far

<img src="/blog/upgrading-nuxt-4-4-to-4-7-timeline.svg" alt="Table: Nuxt 4.5 shipped July 18, site upgraded to 4.5.2 on August 9, 22 days later; 4.6 shipped October 5, site on 4.6.2 October 24, 19 days; 4.6.3 shipped October 27, site upgraded November 3, 7 days; 4.6.4 shipped November 2, site upgraded November 5, 3 days; 4.7 shipped November 23, not yet upgraded">

*When Nuxt shipped each release, and when this site picked it up. The gap got shorter once the releases were security fixes.*

The pattern is visible in the dates. For feature releases I waited a few weeks. For the security releases I upgraded within days.

### 4.5: Vite 8 arrives underneath you

[Nuxt 4.5](https://nuxt.com/blog/v4-5) moved to Vite 8, `unhead` v3 and `unctx` v3. The release post flags `unhead` v3 as a possible breaking type change, because `useHead` types got stricter. It also added experimental SSR streaming, stable error codes like `NUXT_E1001`, a `useLayout` composable and named views.

For me, the Nuxt part was quiet. The [upgrade commit](https://github.com/aksharahegde/pahachaan/commit/5061956bd77591ec3e875902ec97aa94674dbc50) touched `package.json`, the lockfile, and two files that used Comark, which I moved to 0.6 in the same commit. Nothing in my code needed changing for Nuxt itself.

The break came 36 minutes later. On Vercel, server routes failed with `FUNCTION_INVOCATION_FAILED` because Nitro couldn't import `nuxtseo-shared/server`. The [fix](https://github.com/aksharahegde/pahachaan/commit/100a3681896176e8257a34357bc7434d9b2c145c) pinned `nuxtseo-shared` and bumped an override for `nuxt-og-image`. The framework had moved, and one module's dependency tree hadn't caught up.

That's the most useful thing I learned from these upgrades: the Nuxt minor is rarely the problem. The modules around it are.

### 4.6: nuxt/server, sessions, and a new Node floor

[Nuxt 4.6](https://nuxt.com/blog/v4-6) is the big one. It adds `nuxt/server`, a Nuxt-owned import surface for server code, typed against a portable `RequestEvent` built on web standards:

```ts
// server/api/hello.ts
import { defineEventHandler, getQuery } from 'nuxt/server'

export default defineEventHandler((event) => {
  const { name } = getQuery<{ name?: string }>(event)
  return { message: `Hello, ${name ?? 'world'}!` }
})
```

The point is the Nuxt 5 upgrade. Code written against `nuxt/server` runs unchanged on Nitro v2 and v3. Nothing in 4.6 requires you to migrate, and h3 imports keep working.

There's one trap, and the release post calls it out. On Nuxt 4, the auto-imported `defineEventHandler`, `getQuery` and friends are still h3's own helpers, which take a different event shape. If you import some helpers from `nuxt/server` and let others auto-import, you get a `NUXT_E8012` error. Pick one per file.

4.6 also added `runtimeConfig.appSecret` (set with `NUXT_APP_SECRET`) and cookie-sealed sessions built on it, Vue Vapor support, and Nuxt CLI v4 with a new `nuxt dev` panel.

Check one line before upgrading. The release requires Node.js `^22.22.3 || ^24.15.0 || >=26.0.0`. An older Node 22 or 24 in CI, or on your build image, is the first thing that will fail.

My [4.6 upgrade](https://github.com/aksharahegde/pahachaan/pull/129) went in alongside `@nuxtjs/seo` 6, and the notable change was deleting the `nuxt-og-image` and `nuxtseo-shared` overrides from August, which now conflicted with it. Pins added to fix one upgrade got in the way of the next.

### 4.6.3 and 4.6.4: read the behaviour changes

These two patch releases were security releases. [4.6.3](https://github.com/nuxt/nuxt/releases/tag/v4.6.3) fixed five advisories, including a dev server that could read files named in client error reports and could serve Nitro's dev output and the generated app secret. [4.6.4](https://github.com/nuxt/nuxt/releases/tag/v4.6.4) fixed eight more in Nuxt and pulled in `nitropack` 2.13.6 for three in Nitro.

4.6.4 is the one to read carefully, because it changed behaviour on purpose:

- **Production error details are stripped.** Error pages and payloads only carry the message and data of errors you create with `createError`.
- **Webpack and Rspack dev servers check `Host`**, as Vite already did. Custom hostnames and tunnels go in the new `devServer.allowedHosts`.
- **Cached routes are stricter.** `cache`, `swr` and `isr` rules only cache `GET` and `HEAD`, and skip responses that set a cookie or send `Cache-Control: private` or `no-store`.
- **Route rules match encoded slashes**, so `/api%2Fadmin` is covered by `/api/**`.

I upgraded to 4.6.3 a week after release and to 4.6.4 three days after. Neither needed code changes here. That's partly luck: this site's `routeRules` is an empty object, for [reasons I've written about before](/blog/homepage-served-raw-markdown-edge-cache). If your app leans on route rules for caching or auth, those last two bullets are worth a test before you deploy.

### 4.7: validated runtime config

[Nuxt 4.7](https://nuxt.com/blog/v4-7) has several headline features. The one I want most is runtime config validation. Until now, runtime config was typed from its defaults and environment variables were cast with `destr`, so you couldn't declare a required value, and a string like `4848e0` could quietly become a number.

Now any value can be a [Standard Schema](https://standardschema.dev), from Zod, Valibot or ArkType:

```ts
// nuxt.config.ts
import { z } from 'zod'

export default defineNuxtConfig({
  runtimeConfig: {
    apiSecret: z.string(), // required at runtime
    public: {
      mode: z.enum(['preview', 'production']).default('production'),
    },
  },
})
```

<img src="/blog/upgrading-nuxt-4-4-to-4-7-config.svg" alt="Runtime config validation flow: a Zod schema in nuxt.config is compiled at build time into a small description; at server start, environment variables are converted to the described types; if any value is missing or invalid the server refuses to start with one error listing every problem">

*The schema library never ships to the server. Nuxt compiles it into a small description at build time.*

If a value is missing or can't be converted, the server doesn't start, and you get one error listing everything wrong. This site reads several environment variables at build time (`NUXT_PUBLIC_SITE_URL`, `OWNER_NAME`, `STATUS_SITE_SLUG`) and a server-only `ABLY_API_KEY`. The key is exactly the kind of thing I'd rather fail loudly on than discover missing when the visitor globe stays empty.

4.7 also adds `experimental.staticRoutes`, which builds the server route matcher once instead of per request if you never call `router.addRoute()`, and fixes three more security issues, including one where a wildcard `cache` rule could cache a page's `_payload.json` for the wrong user.

### Nitro v3 is a branch experiment

4.7 lets you build with Nitro v3 by adding `nitro` to your dependencies. Remove it to go back. The release post is blunt: "highly experimental", "try it on a branch, not in production". A compatibility layer, `nitroLegacy`, keeps Nitro v2 code running.

Two changes apply regardless of that layer. Route rules use a new pattern syntax, so `/blog/*` now also matches `/blog/2026/hello`. And server code can no longer import packages your app doesn't declare. Nitro v2 quietly fell back to Nuxt's own dependencies, so `nuxt dev` now fails with `Cannot find package 'ufo'`.

With an empty `routeRules`, the first change doesn't touch this site. The second one might, and the only way to know is to try it on a branch.

### Not every break is Nuxt's

The most recent break here wasn't a Nuxt upgrade at all. In December, a routine bump pulled in Vite 8.4.1, and the Nuxt server build failed on a Rolldown `INVALID_EXTERNAL_ID` error, with `unctx` imported as both external and non-external. The [fix](https://github.com/aksharahegde/pahachaan/commit/6be2cd3ff8b23b3f53039f57bb7419001d57385c) pins Vite to 8.3.8 in `overrides`.

That pin now sits in the way of 4.7. When I upgrade, the first question is whether the pin can come out, and the answer comes from deleting it and running a build, not from reading changelogs.

### How I'll take the 4.7 step

1. Check the Node version on every machine that builds the site.
2. Remove the Vite pin and run `bun x nuxt upgrade --dedupe`, which Nuxt recommends so the lockfile pulls the unjs packages along.
3. Build, preview, and click through the pages that use server routes.
4. Read the Security section of the release post and ask, for each advisory, whether this site uses that feature.
5. Add schema validation for the one secret that matters, and see what else it catches.
6. Try Nitro v3 on a separate branch, later.

### What I haven't verified

I haven't run 4.7 on this site yet. The performance numbers in the 4.6 and 4.7 posts, like a 43% smaller server output on the starter app, are the Nuxt team's measurements on their benchmark apps, not mine. And whether the Vite pin can come out with 4.7 is an open question until I try.

Four upgrades in, Nuxt itself hasn't been what broke. The packages around it have.
