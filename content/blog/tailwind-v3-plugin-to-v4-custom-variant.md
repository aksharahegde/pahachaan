---
title: "Porting a Tailwind v3 plugin to v4's CSS-first config"
description: How nuxt-glow's JavaScript Tailwind plugin became four lines of CSS on v4, why "the same plugin still works" was wrong, and the Vite transform that injects the CSS into your build.
path: /blog/tailwind-v3-plugin-to-v4-custom-variant
published: 2027-01-15T12:00:00.000Z
category: open-source
cover: /blog/tailwind-v3-plugin-to-v4-custom-variant.png
thumbnail: /blog/thumbnails/tailwind-v3-plugin-to-v4-custom-variant.png
---

<img src="/blog/tailwind-v3-plugin-to-v4-custom-variant.png" alt="Tailwind v3 to v4: addVariant becomes @custom-variant, a theme color becomes @theme inline, and a Vite transform injects the CSS">

The first commit that added Tailwind v4 support to [nuxt-glow](https://github.com/aksharahegde/nuxt-glow) updated the dependencies, fixed the playground build, and added one line to the README:

> Tailwind CSS v4 is supported with the same plugin export.

The next commit, the same day, deleted that line. Its message:

> Inject glow CSS into the main Tailwind entry so @custom-variant and @theme inline resolve --glow-color at each GlowElement instead of broken :root-scoped color-mix rules.

Both commits went in through the same pull request ([#14](https://github.com/aksharahegde/nuxt-glow/pull/14)) before v2.0.0 was tagged, so the wrong claim never shipped on its own. But the gap between them is the useful part. A v3 plugin can load under v4 and still be wrong, and the way it's wrong says a lot about how v4 thinks about theme values.

### What the v3 plugin did

nuxt-glow renders each glowing element twice and masks the top copy around the cursor. I wrote about [how that works](/blog/glow-effect-with-almost-no-js). The Tailwind side exists so you can style that top copy. It's a small JavaScript plugin with two jobs:

```js
module.exports = plugin(
  ({ addVariant }) => {
    addVariant("glow", ".glow-capture [glow] &");
  },
  {
    theme: {
      extend: {
        colors: {
          glow: "color-mix(in srgb, var(--glow-color) calc(<alpha-value> * 100%), transparent)",
        },
      },
    },
  }
);
```

- **A `glow:` variant.** `glow:bg-red-100` only matches elements inside the `[glow]` copy, so the real content is untouched.
- **A `glow` colour.** Every `<GlowElement color="purple">` sets `--glow-color` on its own copy. `text-glow/50` should mean "this element's glow colour at 50%". The `<alpha-value>` placeholder plus `color-mix` made the opacity modifier work.

You added it to `tailwind.config.js` with `require('@aksharahegde/nuxt-glow/tailwind')`. The module also installed `@nuxtjs/tailwindcss` with a `content` list pointing at its own runtime components, so classes used inside them got generated.

### The first attempt

The v4 commit was mostly plumbing. `tailwindcss` went to v4, `@nuxtjs/tailwindcss` to `7.0.0-beta.1`, and a `postcss.config.cjs` added `@tailwindcss/postcss`. The playground needed one fix: in v4, a Vue `<style>` block that uses `@apply` has to declare `@reference "tailwindcss";` first, because each style block is processed separately and doesn't otherwise know your theme.

The plugin itself didn't change. v4 can still load a JavaScript plugin with `@plugin`, so on paper the same export kept working. The variant probably did. The colour didn't.

### Why the colour broke

In v4, theme values are CSS variables. A colour in the theme becomes a `--color-*` variable on `:root`, and utilities reference it. So a v3-style `glow` colour turns into roughly this:

```css
:root {
  --color-glow: color-mix(in srgb, var(--glow-color) ..., transparent);
}
.text-glow { color: var(--color-glow); }
```

The problem is when `var(--glow-color)` gets resolved. When a custom property's value contains `var()`, the browser substitutes it on the element where that custom property is declared. Here that's `:root`. There's no `--glow-color` on `:root`, so `--color-glow` resolves to nothing useful there, and that already-resolved value is what every descendant inherits. The `--glow-color: purple` sitting on a glow element further down the tree never gets a say.

<img src="/blog/tailwind-v3-plugin-to-v4-custom-variant-root.svg" alt="Comparison: with a plain theme variable, --color-glow is resolved on :root where --glow-color is undefined, and the element inherits the broken value. With @theme inline, the utility uses var(--glow-color) directly, which resolves on the element where the colour is set">

*Same variable, two places to resolve it. Only one of them knows the element's colour.*

Tailwind's [theme docs](https://tailwindcss.com/docs/theme) cover this case under "referencing other variables": when a theme variable points at another variable, use the `inline` option. That puts the value into the utility itself, so `text-glow` becomes `color: var(--glow-color)`, and the lookup happens on the element using the class.

### Four lines of CSS

The whole v4 extension is now `src/runtime/tailwind.css`:

```css
@custom-variant glow (.glow-capture [glow] &);

@theme inline {
  --color-glow: var(--glow-color);
}
```

`@custom-variant` replaces `addVariant` one for one, same selector. `@theme inline` replaces the colour. The `color-mix` and `<alpha-value>` placeholder are gone too, because v4 handles opacity modifiers on theme colours itself, so `bg-glow/20` still works without the plugin spelling out how.

The file is exported as `@aksharahegde/nuxt-glow/tailwind.css`. If you'd rather wire it in yourself, it's one line in your main stylesheet:

```css
@import "@aksharahegde/nuxt-glow/tailwind.css";
```

The old JavaScript plugin is still exported as `./tailwind` for v3 projects.

<img src="/blog/tailwind-v3-plugin-to-v4-custom-variant-map.svg" alt="Mapping from the v3 plugin to v4: addVariant maps to @custom-variant, theme.extend.colors with color-mix maps to @theme inline, tailwind.config.js plugins maps to an injected CSS block, and the content list for runtime components has no replacement in the module">

*What each piece of the v3 plugin became. The last row is the one I still need to look at.*

### Getting the CSS into the user's build

The README says the module registers the variant and colour automatically on v4. There's no config file to add a plugin to anymore, so the module has to put CSS into your build. It does that with a small Vite plugin in `src/module.ts`:

```ts
addVitePlugin(
  {
    name: "nuxt-glow:tailwind",
    enforce: "pre",
    transform(code, _id) {
      if (!code.includes('@import "tailwindcss"') || code.includes("nuxt-glow/tailwind")) {
        return;
      }
      return `${code}\n/* nuxt-glow/tailwind */\n${glowCss}`;
    },
  },
  { client: true, server: true },
);
```

It looks for your Tailwind entry by its import line and appends the glow CSS to the end of it.

`enforce: "pre"` is the important part. Vite runs PostCSS, and with it Tailwind, inside its own CSS transform. A plugin marked `pre` runs before that, so Tailwind sees the appended `@custom-variant` and `@theme inline` as if you'd written them in your stylesheet. Without `pre`, the CSS could arrive after Tailwind had already compiled the file.

The guard does double duty. The appended block starts with a `/* nuxt-glow/tailwind */` comment, so a file that's already been transformed won't get the CSS twice. And if you imported `@aksharahegde/nuxt-glow/tailwind.css` by hand, that path also contains `nuxt-glow/tailwind`, so the automatic injection steps aside.

### What I'd still check

Reading this code again for this post, I found three things I haven't tested and should.

- **The match is literal.** The transform looks for exactly `@import "tailwindcss"`, with double quotes. `@import 'tailwindcss'` won't match. I also read `@nuxtjs/tailwindcss` 7.0.0-beta.1's source: if your project has no stylesheet importing Tailwind, it generates one, and that file imports Tailwind by its resolved absolute path, not by the string `"tailwindcss"`. If I'm reading that right, the automatic injection only works when you have your own Tailwind entry file, like the playground does. The manual import works either way.
- **There's no file filter.** The transform ignores `_id`. Any module whose source contains that import string is a candidate, not just CSS files. Checking for a `.css` extension would be safer.
- **The module's own classes may not be generated.** The v3 setup listed the runtime components in `content`. That config is gone. Tailwind v4 [skips `node_modules`](https://tailwindcss.com/docs/detecting-classes-in-source-files) when it scans for classes, and the v7 Nuxt module registers your Nuxt layers as sources, not installed modules. `GlowElement` relies on `grid` and `GlowCapture` on `relative`. Most apps use both somewhere, which would hide the gap, and the playground certainly does. An `@source` line pointing at the runtime components, or just inline styles for those two properties, would remove the dependency.

None of these have bug reports. They're just what I see when I read the code with v4's rules in mind.

The port itself was small. Four lines of CSS replaced a JavaScript plugin. The lesson was in the one that looked like it still worked.
