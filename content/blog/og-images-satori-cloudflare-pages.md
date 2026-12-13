---
title: "Dynamic OG images on Cloudflare Pages and the font that wouldn't load"
description: The Monochrome landing page renders its share card on the fly with satori and resvg on Cloudflare Pages. The fonts needed one config flag, and the reason I wrote down for it doesn't quite match the docs.
path: /blog/og-images-satori-cloudflare-pages
published: 2027-01-26T12:00:00.000Z
category: engineering
cover: /blog/og-images-satori-cloudflare-pages.png
thumbnail: /blog/thumbnails/og-images-satori-cloudflare-pages.png
---

<img src="/blog/og-images-satori-cloudflare-pages.png" alt="OG images: a Vue template rendered by satori and resvg on Cloudflare Pages, with fonts resolved through @nuxt/fonts">

The landing page for Monochrome, my black-and-white photo app, was a one-afternoon build. Six commits on July 1, from "Initial commit" to "Redesign hero CTA". One of those commits turned on dynamic Open Graph images, so a link to [monochrome.akshara.dev](https://monochrome.akshara.dev) shows a proper card instead of a blank box.

That commit flipped `ogImage.enabled` from `false` to `true`. In the same diff, both font families in `nuxt.config.ts` gained one line:

```ts
fonts: {
  families: [
    { name: 'Playfair Display', provider: 'google', weights: [400, 500, 600], styles: ['normal', 'italic'], global: true },
    { name: 'Inter', provider: 'google', weights: [300, 400, 500, 600], global: true },
  ],
},
```

The README explains it: `global: true` is "required for OG image generation to resolve them, since Tailwind v4 `@theme` font references aren't scanned by `@nuxt/fonts` on their own."

Rereading the docs for this post, I think the flag is right and the reason is slightly off. More on that below. First, what actually draws the card.

### What renders the card

The site is Nuxt 4 with `@nuxtjs/seo` 5.3.1, which brings in nuxt-og-image (6.7.0 in the lockfile). The card is a Vue component, `app/components/OgImage/Monochrome.satori.vue`. The `.satori` suffix picks the renderer. Props for title, an italic emphasis line, and a description, with defaults, so the homepage just calls:

```ts
defineOgImage('Monochrome', {
  title: 'Monochrome',
  emphasis: 'by intelligence.',
  description: 'AI analyzes your photo and reveals its truest monochrome expression.',
})
```

At request time, the pipeline goes like this:

<img src="/blog/og-images-satori-cloudflare-pages-pipeline.svg" alt="OG image pipeline: a crawler requests the og:image URL, nuxt-og-image renders the Vue template to a node tree, satori lays it out into SVG using font buffers from @nuxt/fonts, resvg-wasm rasterises it to a 1200 by 630 PNG, and Cloudflare caches the result">

*One request, four stages. The fonts arrive as binary data, not as CSS.*

[Satori](https://github.com/vercel/satori) takes an HTML-like tree and lays it out into an SVG string. It isn't a browser. Its README is clear that it's "not a complete CSS implementation", and properties it doesn't know are ignored. That's why the template is all inline styles and flex containers: a dark background, the hero photo at 14% opacity under a 55% overlay, the split logo mark drawn as two gradient divs, and the site domain pulled from `useSiteConfig()` in the corner. Resvg then turns the SVG into a PNG.

This is the card the live site serves today:

<img src="/blog/og-images-satori-cloudflare-pages-card.png" alt="The Monochrome Open Graph card: MONOCHROME wordmark, the headline Monochrome by intelligence in Playfair Display with the second line in italic, a one-line description in Inter, and monochrome.akshara.dev in the corner">

*The real output, fetched from the og:image URL. Playfair Display for the headline, Inter for everything else.*

### Why Cloudflare needs the wasm build

The first OG commit added `satori` and `@resvg/resvg-js`. The deploy commit, which set `nitro.preset: 'cloudflare_pages'`, also added `@resvg/resvg-wasm`. `resvg-js` ships native binaries for Node. A Cloudflare Pages Function isn't Node and can't load a native addon, so the rasteriser has to be the WebAssembly build. Both packages are still listed in `package.json`.

### Fonts are data, not CSS

Here's the part that matters. Satori never looks at a stylesheet for fonts. Its README: "Only the fonts passed in the `fonts` option are used." You hand it the font files as buffers. A `font-family: 'Playfair Display'` in the template does nothing unless someone has already fetched Playfair Display and passed it in.

nuxt-og-image does that fetching through `@nuxt/fonts`. Its [custom fonts guide](https://nuxtseo.com/docs/og-image/guides/custom-fonts) says Inter at 400 and 700 is bundled, and "for any other font, Nuxt OG Image uses the @nuxt/fonts module." It also says `@font-face` rules in global CSS and CDN links "will not work".

So the template asks for Playfair Display at weight 500, roman and italic, and Inter at 300, 400 and 500. Only Inter 400 is covered out of the box. Everything else has to come from `@nuxt/fonts`.

### My explanation vs the docs

The README blames Tailwind v4. The site's tokens live in `@theme`:

```css
@theme {
  --font-serif: 'Playfair Display', Georgia, serif;
  --font-sans: Inter, system-ui, sans-serif;
}
```

The theory was that `@nuxt/fonts` only sees fonts it finds in CSS, and a font name inside a custom property isn't a `font-family` declaration, so it never resolves them.

The [@nuxt/fonts configuration docs](https://nuxt.com/modules/fonts/configuration) don't really back that up. There's a `processCSSVariables` option that defaults to `font-prefixed-only`, which covers variables named `--font-*`, exactly what Tailwind v4 generates. The docs say turning it fully on for Tailwind v4 is "no longer needed or recommended in v0.11.0 and later". The site uses 0.14.

The nuxt-og-image guide gives a better reason. It recommends `global: true` for fonts used in OG images, because it "resolves a family independently of your site's CSS". My card's fonts are set in inline styles inside a server-only component, and the weights don't line up with what the page uses. Whatever `@nuxt/fonts` finds by scanning the site, it has no reason to resolve Inter 300 or Playfair italic 500 just for a template it never scans. `global: true` resolves the declared families and weights regardless.

The flag stays. The README sentence should change.

### What a cold render costs

The card isn't prerendered. It's rendered on request by the Pages Function. Fetching the og:image URL from the homepage while writing this returned:

```text
x-og-cache: MISS
cache-control: public, max-age=259200, s-maxage=259200, immutable
server-timing: ... image-fetch;dur=369, ... font-load;dur=1171, ... render-total;dur=1565, total;dur=1565
```

On that request, loading fonts took about 1.2 of the 1.6 seconds, and fetching the background photo most of the rest. I ran the same request again a few minutes later. Still `x-og-cache: MISS`, but `font-load` was 44ms and the total was 80ms. So the expensive part looks like a cold worker fetching fonts for the first time, not the rendering itself, and once fonts are in memory a re-render is cheap. Two requests is an anecdote, not a benchmark.

The `cache-control` header lets browsers and the CDN keep the PNG for three days. The module's own cache missed both times, and I haven't looked into why. Crawlers fetching share cards don't mind a second and a half, but if I had many pages with distinct cards, prerendering them at build time would be the obvious change. You can check any nuxt-og-image site the same way:

```bash
OG=$(curl -sL https://monochrome.akshara.dev | grep -o 'og:image" content="[^"]*' | cut -d'"' -f3)
curl -s -o /dev/null -D - "$OG" | grep -i -E '^(x-og-cache|server-timing|cache-control)'
```

### The 48-line compare slider

The hero has a before/after slider. It's the other piece of this site with any logic in it, and the whole script block is 48 lines. Two images stacked, and the top one clipped:

```vue
<div class="absolute inset-0 overflow-hidden" :style="{ clipPath: `inset(0 0 0 ${position}%)` }">
  <img :src="bwSrc" class="absolute inset-0 size-full object-cover grayscale contrast-[1.08] brightness-[0.95]">
</div>
```

`position` is a percentage. Pointer down on the container calls `setPointerCapture`, so the drag keeps tracking even when the pointer leaves the image. Pointer move converts `clientX` into a clamped 0 to 100. The handle is a real `<button>`, and ArrowLeft and ArrowRight move it in steps of 2%. `touch-none` on the container stops the browser from panning the page while a finger drags. No library.

<img src="/blog/og-images-satori-cloudflare-pages-slider.svg" alt="Compare slider structure: a color image at the bottom, a grayscale copy on top clipped with clip-path inset from the left by position percent, a divider line and a button handle at the same position, driven by pointer capture and arrow keys">

*Two images, one clip-path, one number.*

### What it doesn't do

- **The monochrome half isn't the app's output.** Both `colorSrc` and `bwSrc` default to `/images/hero.jpg`, and the hero uses the defaults. The black-and-white side is the same photo with a CSS grayscale filter. There's a `hero-bw.jpg` in `public/images` that nothing uses. For a page selling an AI conversion, that's worth fixing.
- **The slider is only half accessible.** The button has an `aria-label` and keyboard steps, but no `role="slider"` or `aria-valuenow`, so a screen reader doesn't hear the position.
- **I never tested the flag's absence.** I don't have a record of what the card looked like without `global: true`, or whether it fell back to bundled Inter for everything. The explanation above comes from the docs, not from an experiment, and the docs I read are the current ones, not necessarily the exact versions in the lockfile.

The card renders in the right fonts. I just had the wrong story about why.
