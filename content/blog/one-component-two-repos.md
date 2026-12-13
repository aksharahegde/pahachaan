---
title: "One component, two repos: what drifted between vue-glow and nuxt-glow"
description: I published the same glow component as a Nuxt module and a Vue plugin two days apart in 2023. Three years later, the Nuxt version has fixes the Vue version never got. Here's the diff, and why it happened.
path: /blog/one-component-two-repos
published: 2027-01-16T12:00:00.000Z
category: open-source
cover: /blog/one-component-two-repos.png
thumbnail: /blog/thumbnails/one-component-two-repos.png
---

<img src="/blog/one-component-two-repos.png" alt="One component, two repos: vue-glow and nuxt-glow started identical and drifted apart">

On December 22, 2023, I published [nuxt-glow](https://github.com/aksharahegde/nuxt-glow), a Nuxt module that adds a mouse-tracing glow to components. Two days later I published [vue-glow](https://github.com/aksharahegde/vue-glow), the same two components packaged as a plain Vue 3 plugin. Same idea, same markup, same CSS.

vue-glow 2.0.0 came out in October 2026. Its `GlowCapture` still reads the pointer position with `e.layerX`, a bug nuxt-glow fixed in August. It still crashes on unmount in a case nuxt-glow fixed in March 2024. Nobody decided that. The two repos just stopped being the same code, one commit at a time.

This is what drifted, and why I think it was always going to.

### Where they started

The starting point is easy to establish, because vue-glow is a time capsule. Its `GlowCapture.vue` today is an options object with a `setup()` function, in plain JavaScript:

```js
export default {
  props: { className: String, size: Number, rest: Object },
  setup() {
    const elementParent = ref(null);
    const move = (e) => {
      if (e.pointerType === "mouse") {
        requestAnimationFrame(() => {
          elementParent.value.style.setProperty("--glow-x", `${e.layerX}px`);
          elementParent.value.style.setProperty("--glow-y", `${e.layerY}px`);
        });
      }
    };
    // ...
  },
};
```

(Props trimmed. The real ones have defaults.) nuxt-glow's component looked like this too until March 2025, apart from one guard it picked up in 2024. The mechanism in both is the one I described in [how the glow works](/blog/glow-effect-with-almost-no-js): the capture writes two CSS variables, and each glow element masks a duplicated copy of its content with a radial gradient.

### What nuxt-glow picked up

Over three years, nuxt-glow collected five changes that matter here. Three of them came from people I don't know.

<img src="/blog/one-component-two-repos-timeline.svg" alt="Timeline from December 2023 to October 2026. nuxt-glow receives an unmount guard in March 2024, a playground class fix in March 2025, script setup with TypeScript in March 2025, the layerX fix and Tailwind v4 CSS-first config in August 2026. vue-glow receives only dependency upgrades, ending with v2.0.0 in October 2026">

*Every component fix landed on the top line. The bottom line got tooling upgrades.*

- **An unmount guard, March 2024.** [Antoine Zanardi's PR #3](https://github.com/aksharahegde/nuxt-glow/pull/3) reported `Cannot read properties of null (reading 'removeEventListener')` when a component containing a `GlowCapture` was hidden with `v-if`. By the time `onUnmounted` runs, the template ref is already `null`. The fix is three lines: return early if the ref is gone.
- **Static class names in the playground, March 2025.** [Yuran's PR #7](https://github.com/aksharahegde/nuxt-glow/pull/7) replaced template strings like `` `bg-${feature.colorClass}/20` `` with full class names, because Tailwind only generates classes it can find as complete strings in your source. This one was in the demo, not the library, so vue-glow didn't need it. It's on the list because it's the same lesson either way.
- **`<script setup lang="ts">`, March 2025.** I rewrote both components in a series of refactors on the same day. Same behaviour, different shape, and the first point where a diff between the two repos stopped being trivial.
- **The layerX fix, August 2026.** [Issue #4](https://github.com/aksharahegde/nuxt-glow/issues/4), "Glow stop working if pointer point on relative object", was fixed by [webbrain-one in PR #10](https://github.com/aksharahegde/nuxt-glow/pull/10). `layerX` is non-standard and measured from the nearest positioned element, so a `position: relative` child under the cursor moved the origin. The fix computes `clientX - rect.left` from the capture's own rect.
- **Tailwind v4 the CSS-first way, August 2026.** The JavaScript plugin was replaced by `@custom-variant` and `@theme inline`, after the first attempt left per-element glow colours resolving on `:root`. I wrote that one up in [porting the plugin to v4](/blog/tailwind-v3-plugin-to-v4-custom-variant).

### What vue-glow got instead

vue-glow had four pull requests in the same period. All four are mine, and all four are dependency upgrades. The last one, in October 2026, moved it to Vite 8, Tailwind 4 and Vue 3.5.44, switched to `@tailwindcss/vite`, and became the 2.0.0 release. It was an agent-run upgrade, and the commit says so in its co-author line.

It upgraded the tooling, which is what it was for. Comparing the components with nuxt-glow wasn't part of it, and I didn't do it either.

The Tailwind part is where this shows. vue-glow's own stylesheet loads the old plugin on v4 like this:

```css
@import "tailwindcss";
@source "../index.html";
@plugin "./tailwind.js";
```

The README recommends the same `@plugin` line to users. That's the setup nuxt-glow's fix commit described as producing "broken :root-scoped color-mix rules" for the `glow` colour. I haven't run vue-glow 2.0.0 to confirm the colour breaks in exactly the same way, but it's the same plugin loaded the same way, and I'd expect it to. I can't point to the repo to check either: its `App.vue` is a placeholder heading, so nothing in the repo renders a glow at all.

### The packaging drift

The component code isn't the only thing that drifted. The packages look nothing alike now.

<img src="/blog/one-component-two-repos-diff.svg" alt="Comparison table of vue-glow 2.0.0 and nuxt-glow 2.0.1 across pointer position, unmount, component style, build output, types, Tailwind v4 setup, tests and how position relative is set">

*Same feature, two packages. Most rows went one way.*

- **Build output.** vue-glow builds with Vite library mode, `formats: ["umd"]` only. Its `exports` map points both `import` and `require` at the UMD file. There are no type declarations. nuxt-glow ships through `@nuxt/module-builder` with `.mjs` and `.d.mts` files.
- **Vue as a dependency.** vue-glow lists `vue` under `dependencies`, not `peerDependencies`. Libraries usually make the framework a peer so the app's copy is the only copy. I haven't seen this cause a duplicate Vue in practice, but it's the kind of thing that eventually does.
- **The README.** It says to register the plugin with `Vue.use(VueGlow)`. That's the Vue 2 global API. In Vue 3 it's `app.use(VueGlow)` on the app you created.
- **Small things.** vue-glow sets `position: relative` as an inline style on the capture. nuxt-glow uses a `relative` class. Neither is wrong, but they're no longer the same component.

### Why it happened

Looking at the history, the reason is boring. Every external contribution, all three, went to nuxt-glow. People found the Nuxt module, used it, hit bugs, and filed them where they were. A fix landed in the repo it was reported against, and nothing connected the two.

There's no shared code between them. Each repo has its own copy of `GlowCapture.vue` and `GlowElement.vue`, so a fix in one is a manual port to the other, and a manual port only happens if someone remembers. Neither repo has tests that would catch it either. nuxt-glow has a single SSR smoke test, and vue-glow has none.

I don't think this is unusual. "Sister packages" are usually a copy that someone intends to keep in sync, and intent isn't a mechanism.

### What I'd do

The short-term fix is obvious: port the unmount guard and the layerX fix to vue-glow, move its Tailwind setup to the same four lines of CSS, fix the README, and make `vue` a peer dependency. That's an afternoon.

But that only resets the clock. The fix that stops the drift is having one copy of the components. The natural shape is for vue-glow to own them and for nuxt-glow to register vue-glow's components instead of its own. That has costs I'd have to take on first:

- vue-glow would need an ESM build, and ideally to ship its `.vue` sources, so a Nuxt module can register them as components. A UMD bundle doesn't give it that.
- Both would need to agree on TypeScript, which means vue-glow moving to `<script setup lang="ts">` too.
- nuxt-glow would become a thin wrapper: the Tailwind injection and two `addComponent` calls.

Until then, the cheapest guard is a line in each README saying where fixes land first, and a habit of opening the other repo whenever one gets a bug report.

Two copies of the same component aren't twins. They're a fork that hasn't noticed yet.
