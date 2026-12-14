---
title: "Previewing Nuxt 5 today"
description: One line in nuxt.config turns on most of Nuxt 5's defaults while you're still on Nuxt 4. What it flips, what it leaves out, what it would hit on this site, and how Node's new yearly releases fit into the same plan.
path: /blog/previewing-nuxt-5-today
published: 2026-12-07T12:00:00.000Z
category: engineering
cover: /blog/previewing-nuxt-5-today.png
thumbnail: /blog/thumbnails/previewing-nuxt-5-today.png
---

<img src="/blog/previewing-nuxt-5-today.png" alt="Previewing Nuxt 5: future.compatibilityVersion 5 flips Nuxt 5 defaults on Nuxt 4, Nitro v3 is a separate switch, and the Node floor moves">

The hard part of a major upgrade is finding out what breaks while you're still under pressure to ship it. Nuxt offers a way around that: you can turn on most of Nuxt 5's behaviour while still on Nuxt 4, find the breaks on a quiet afternoon, and fix them one at a time.

When I wrote this, no stable Nuxt 5.0 had shipped. The [upgrade guide](https://nuxt.com/docs/4.x/getting-started/upgrade#testing-nuxt-5) describes it as "currently in development". But since Nuxt 4.2 there has been a flag for previewing it, and by 4.7 that flag covers a lot of ground.

This is what the flag does, what it doesn't, what it would hit on this site, and why the Node version belongs in the same plan.

### What the flag is

It's one line:

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  future: {
    compatibilityVersion: 5,
  },
})
```

It doesn't install anything. It changes defaults throughout your config to Nuxt 5's, and per the [4.6 release post](https://nuxt.com/blog/v4-6), you can still toggle each one individually. That second part is what makes it useful. If turning on the flag breaks ten things, you can switch nine of them back off and fix them one by one.

### What flips

The upgrade guide lists more than twenty changes. Grouped by where they'll hit you:

**Routing and pages**
- Case-sensitive routing, so `/About` no longer matches `pages/about.vue`.
- Typed pages and normalized page names.
- `navigateTo` in middleware returns early instead of continuing.

**Server**
- Nitro auto-imports are off. Server code imports its helpers explicitly, for example from `nuxt/server`.
- Runtime config environment variables are converted to the type of the value they replace, rather than cast with `destr`, and the server won't start if one can't be converted.
- Page errors return the error page and server route errors return JSON, regardless of request headers.

**Rendering**
- `<NuxtErrorBoundary>` catches errors during server rendering too.
- Payload extraction defaults to `'client'`.
- Client-only components use comment nodes instead of `<div>` as placeholders.

**Build and types**
- The Vite Environment API is enabled, which changes how Vite plugins are registered.
- The Options API is compiled out of the client bundle.
- PostCSS defaults (`autoprefixer`, `cssnano`) are off unless you configure them.
- Generated tsconfigs enable `noUncheckedSideEffectImports` and stop using `baseUrl`.

Most of these are small on their own. The risk is in the combination, which is why the flag beats reading the list.

### What it doesn't flip

The biggest change in Nuxt 5 isn't behind this flag. Nuxt 5 builds with Nitro v3, and the guide says so directly: the flag "describes what the flag changes on Nuxt 4. Nuxt 5 itself carries further changes that no flag enables here, such as the upgrade to Nitro v3".

Nitro v3 has its own switch, added in [4.7](https://nuxt.com/blog/v4-7): add `nitro` to your dependencies and Nuxt builds with it. Remove it and you're back on Nitro v2.

<img src="/blog/previewing-nuxt-5-today-switches.svg" alt="Two independent switches on Nuxt 4: future.compatibilityVersion 5 in nuxt.config flips Nuxt 5 defaults for routing, server, rendering and build; adding the nitro package flips the server engine to Nitro v3. Both together approximate Nuxt 5">

*Two switches, tested separately. Both together get you close to Nuxt 5, but not all the way.*

I'd test them in that order and not at the same time. The compatibility flag changes how your app behaves. Nitro v3 changes the engine under it. If both are on and something breaks, you don't know which one broke it.

### What it would hit on this site

I haven't flipped the flag on [pahachaan](https://github.com/aksharahegde/pahachaan), the repo behind this site, yet. But some of the damage is visible from reading the code.

The clearest one is server auto-imports. This site has seven server handlers, and all seven call `defineEventHandler` without importing it. Two of them import other helpers from `h3` explicitly. With the flag on, Nitro auto-imports are off, so every one of those files needs an import. The guide's escape hatch is `experimental.nitroAutoImports: true`. The better fix is importing from `nuxt/server`, since that's the surface that survives into Nuxt 5.

Some items on the list won't matter here. All fifteen page files have lowercase names, so case-sensitive routing shouldn't change any URL. `routeRules` is empty, so Nitro v3's new route pattern syntax has nothing to reinterpret.

And some I can't predict by reading. The Vite Environment API change depends on how each module registers Vite plugins, and this site runs `@nuxt/ui`, `@nuxt/content`, `@nuxtjs/seo` and a few others. That's exactly what the flag is for.

### The Node floor

The [Nuxt 5 upgrade guide](https://nuxt.com/docs/5.x/getting-started/upgrade) says Nuxt 5 supports Node.js `^22.22.0`, `^24.15.0` and `>=26.0.0`. On Node 24, anything from 24.11 to 24.14 has to move up.

If you're on a recent Nuxt 4, you've mostly paid this already. Nuxt 4.6 requires `^22.22.3 || ^24.15.0 || >=26.0.0`. The catch is in that first range. Node's [release schedule](https://github.com/nodejs/Release) puts Node 22's end of life at April 30, 2027. A Nuxt 5 app that still builds on Node 22 is building on a line with less than five months of support left, as this post goes out.

### Node goes yearly

Node is also changing how it releases. The [official announcement](https://nodejs.org/en/blog/announcements/evolving-the-nodejs-release-schedule) says that starting with Node 27, there will be one major per year instead of two:

- a new major every April, with LTS promotion in October,
- no more odd/even split, so every release becomes LTS,
- an alpha channel from October to March, where semver-major changes are allowed,
- version numbers matching the calendar year, so 27.0.0 in 2027 and 28.0.0 in 2028.

Node 26 was the last release under the old model. It entered LTS in October 2026, and Node 27's alpha opened the same month.

<img src="/blog/previewing-nuxt-5-today-node.svg" alt="Node release timeline: Node 22 end of life April 2027; Node 24 LTS until April 2028; Node 26 LTS from October 2026 to April 2029; Node 27 alpha from October 2026, current from April 2027, LTS from October 2027">

*The lines that matter for a Nuxt 5 upgrade in 2027. Dates from Node's release schedule.*

For an app, this mostly simplifies things. The announcement puts it plainly: "If you already only upgrade to LTS versions, little changes beyond version numbering." What it does change is the cadence of your CI matrix. Expect one new line a year, and treat it as a scheduled job rather than a surprise.

This is how I'd write the `engines` field and the matrix for a Nuxt app heading to 5:

```json
"engines": {
  "node": "^24.15.0 || >=26.0.0"
}
```

```yaml
strategy:
  matrix:
    node: [24, 26]
```

I'd leave out Node 22 deliberately, even though Nuxt 5 supports it, because of the April 2027 end of life. Node asks library authors to add alpha releases to CI early. For an app, I'd add Node 27 to the matrix when it reaches Current in April, not before.

This site deploys to Cloudflare Workers, so Node only matters where it builds. It doesn't have an `engines` field yet. It should.

### How I'd run the preview

1. Make a branch. Turn on `compatibilityVersion: 5` and nothing else.
2. Run `nuxt build` and `nuxt dev`, and read every warning. Nuxt's diagnostics carry stable codes, so they're greppable. The Nuxt 5 guide, for example, names `NUXT_B9007` for server code that relies on auto-imports.
3. Fix by category. Server imports first, since they're mechanical. Then whatever the build reports.
4. When a change is hard, turn that one default back off and keep going. Come back to it separately.
5. Once the flag is clean, start a second branch for Nitro v3.

At the end you have a branch where Nuxt 4 behaves like Nuxt 5. The real upgrade then becomes a version bump plus Nitro.

### What I haven't verified

I haven't run the flag on this site. The predictions above come from reading the code and the upgrade guide, and the Vite Environment API item is a genuine unknown. I also don't know when Nuxt 5.0 will ship, or whether its final Node range will match the one in the guide when I wrote this.

Most of a major upgrade can be done on the old major. The trick is starting before you have to.
