---
title: "Trying Vue Vapor mode without betting production on it"
description: Vapor mode opts in one component at a time, but the Vue release it needs is a release candidate for your whole app. What Vapor is, what the RC label actually costs, how Nuxt wires it up, and how I'd try it safely.
path: /blog/trying-vue-vapor-without-betting-production
published: 2026-12-12T12:00:00.000Z
category: engineering
cover: /blog/trying-vue-vapor-without-betting-production.png
thumbnail: /blog/thumbnails/trying-vue-vapor-without-betting-production.png
---

<img src="/blog/trying-vue-vapor-without-betting-production.png" alt="Vue Vapor mode: opt in per component with script setup vapor, but the whole app runs on a Vue 3.6 release candidate">

Vue 3.6 entered release candidate on July 18, 2026. On December 11 it reached rc.19. That same week, the version npm installs by default for `vue` was still 3.5.47. Nineteen release candidates in five months is a lot of "almost ready".

The feature everyone is waiting on is Vapor mode, and Nuxt 4.6 added support for it in October. The pitch is that you can try it one component at a time. That's true, and it hides the part that matters: opting in one component still moves your entire app onto a pre-release Vue.

This post covers what Vapor is, what the RC label actually costs, how Nuxt wires it up, and how I'd try it without betting a production site on it.

### What Vapor is

The [rc.1 release notes](https://github.com/vuejs/core/releases/tag/v3.6.0-rc.1) describe Vapor mode as "a new compilation mode for Vue Single-File Components" aimed at smaller baseline bundles and better performance. Normal Vue components render through a virtual DOM. Vapor components compile to code that updates the real DOM directly.

It's opt-in per component, and it supports a subset of Vue. You mark a component with `vapor`:

```vue
<script setup vapor>
const count = ref(0)
</script>

<template>
  <button @click="count++">count is {{ count }}</button>
</template>
```

The notes say Vapor "has demonstrated the same level of performance as Solid and Svelte 5" in [third-party benchmarks](https://github.com/krausest/js-framework-benchmark). That's the Vue team's summary of a benchmark, not a measurement of your app. Treat it as a reason to look, not a result.

### What the RC label actually costs

Here's the part the per-component framing glosses over. The `vapor` attribute only affects the components that have it. The Vue version it needs affects everything.

Nuxt's [Vapor docs](https://nuxt.com/docs/4.x/guide/concepts/vuejs-development#vapor-mode) say you need a release candidate with the interop fixes, and suggest:

```json
{
  "dependencies": {
    "vue": "^3.6.0-rc.6"
  }
}
```

A range like `^3.5.47` will never resolve to a pre-release, so you have to change it. Once you do, every component in your app runs on the 3.6 RC runtime, including the ones that never touch Vapor and every component from every UI library you use. And 3.6 isn't only Vapor. The same release notes describe "a major refactor of `@vue/reactivity` based on alien-signals". That's the reactivity system under every `ref` and `computed` in your app.

So the real bet isn't "one component in an experimental mode". It's "the whole app on a release candidate of the framework, plus one component in an experimental mode". The first half is the bigger risk.

The notes are honest about where they think Vapor is today. They recommend it for "partial usage in existing apps, such as implementing a performance-sensitive page in Vapor Mode" and for "building small new apps entirely in Vapor Mode". Nuxt is more cautious. Its docs mark Vapor support as experimental, say "the API may change", and recommend trying it in a fresh project rather than an existing one.

### Turning it on in Nuxt

Nuxt 4.6 supports Vapor in interop mode. Your app root stays on the virtual DOM, and you opt pages or components in:

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  vue: {
    vapor: true,
  },
})
```

That installs Vue's `vaporInteropPlugin`, so Vapor and virtual DOM components can render inside each other. Per the [4.6 release post](https://nuxt.com/blog/v4-6), routing, `useAsyncData`, layouts and most built-in components work without changes. If you enable `vue.vapor` on a Vue that's too old, Nuxt warns and turns it off.

<img src="/blog/trying-vue-vapor-without-betting-production-regions.svg" alt="App tree in Nuxt's interop mode: the app root, layout and most pages stay virtual DOM; one performance-sensitive page is a Vapor region with Vapor child components; the whole tree runs on the Vue 3.6 RC runtime">

*Interop mode in one picture. Vapor lives in regions you choose, but the runtime under all of it is the RC.*

The Vue team's advice is to keep regions distinct: "we recommend having distinct regions in an app where one rendering mode or the other is used, and avoiding mixed nesting as much as possible." A whole page in Vapor is a better first experiment than a Vapor button inside a virtual DOM card inside a Vapor list.

### What doesn't work

From the Vue release notes, these are unsupported in Vapor components:

- the Options API
- `app.config.globalProperties`
- `getCurrentInstance()`, which returns `null`
- `@vue:xxx` per-element lifecycle events
- `v-memo`
- `$el`, `$props`, `$attrs`, `$slots` and `$refs` on component template refs

Nuxt adds its own list. Full Vapor apps aren't supported yet. `<ClientOnly>`, `<NuxtIsland>`, server components and head components that read text children, like `<Title>`, can't inspect Vapor slot content. `defineNuxtComponent` with `asyncData` is out because it's Options API. Keyed `onPrehydrate` falls back to the unkeyed form.

Two behaviours are worth knowing before you debug them by accident:

- **Event delegation.** Vapor delegates eligible events to `document`. If an ancestor calls `stopPropagation()`, the event never gets there and your Vapor handler silently doesn't run.
- **Slots aren't a dry run.** In Vapor, calling `slots.default()` renders the slot, creating DOM and effects. Code that calls it just to check whether a slot has content will misbehave.

Custom directives also have a different interface in Vapor: a function that receives the element and a reactive getter, not an object with lifecycle hooks.

### Where it might help

Going by the Vue team's own recommendation, the best candidate is a single page that's performance-sensitive, built from your own components, and light on third-party UI. Something like a dense table, a long list or a dashboard, where render cost is visible. A mostly static marketing page has little to gain.

The worst candidate is a page built on a virtual DOM component library. The release notes warn that interop "does not yet account for all possible edge cases", and give exactly this example: "there may still be rough edges when using a VDOM-based component library in Vapor Mode."

### How I'd try it

<img src="/blog/trying-vue-vapor-without-betting-production-steps.svg" alt="Four steps: a fresh Nuxt project on the Vue RC; one page converted with the vapor attribute; measure bundle size and interaction time against the same page without vapor; only then a branch of the real app with a preview deployment, rolled back by removing the attribute and the Vue pin">

*Each step is cheap to undo. Production stays on stable Vue until the last one has earned it.*

1. **Fresh project first.** Spin up a new Nuxt app on the Vue RC with `vue.vapor: true`, as Nuxt recommends. Daniel Roe's [nuxt-vapor-demo](https://github.com/danielroe/nuxt-vapor-demo) is a working reference.
2. **Port one page.** Copy over the page you'd actually want to speed up, with its own components, and add `vapor` to it.
3. **Measure the same page both ways.** Build it with and without the `vapor` attribute. Compare the page's chunk size in the `nuxt build` output, and record the same interaction in the browser's Performance panel a few times for each. If the difference doesn't show up, stop here.
4. **Only then, a branch of the real app.** Bump Vue to the RC on a branch, enable Vapor, convert that one page, and deploy to a preview URL, not production. Click through every page, not just the Vapor one, because the RC runtime is under all of them.

Rolling back is cheap at every step. Without the `vapor` attribute, a `<script setup>` component compiles as a normal component again, as long as you didn't write Vapor-style custom directives for it. Remove `vue.vapor`, put the Vue range back on 3.5, and you're where you started.

### Why I'm not doing it on this site yet

This site, [pahachaan](https://github.com/aksharahegde/pahachaan), is on `vue` 3.5.47, and 28 of its 50 Vue files use components from `@nuxt/ui`, a virtual DOM component library. That's the case the release notes say may have rough edges. Its pages are also mostly content. There's no dense, interaction-heavy page where render cost is the bottleneck, which is the case Vapor is meant for.

So for me, the fresh-project route is the only one that makes sense today, and moving this site will wait for a stable 3.6.

### What I haven't verified

I haven't measured Vapor on any app of mine. The performance claim comes from Vue's release notes. The version range is the one Nuxt's docs suggested when I wrote this. Nuxt's 4.6 release post says `^3.6.0-rc.2`, and the docs now say `rc.6`, so check the docs before you pin. I also don't know when 3.6 will be stable. The number of release candidates says only that the Vue team isn't rushing it.

Vapor is opt-in per component. The release candidate underneath it isn't.
