---
title: "CSS that went Baseline in 2026"
description: text-box-trim, sibling-index(), progress(), alpha() and sizes="auto" all reached every major browser in August and September 2026. Small demos, the fallbacks I'd write, and one popular feature that isn't Baseline yet.
path: /blog/css-that-went-baseline-in-2026
published: 2027-03-21T12:00:00.000Z
category: engineering
cover: /blog/css-that-went-baseline-in-2026.png
thumbnail: /blog/thumbnails/css-that-went-baseline-in-2026.png
---

<img src="/blog/css-that-went-baseline-in-2026.png" alt="CSS that went Baseline in 2026: text-box-trim, sibling-index, progress, alpha and sizes auto">

Most new CSS lands in one browser and then waits. `text-box-trim` was in Chrome for a year and a half before it was safe to rely on, and in the meantime the fix for a button that looks like it sits low was still a one-pixel padding hack. Then a feature finally lands everywhere and nobody announces it, because the last browser to ship it is just one line in a monthly roundup.

August and September 2026 had a lot of those lines. This is the short list I care about for the kind of sites I build, with a small demo of each, and the fallback I'd write while older browsers are still around.

### What "Baseline" means here

Baseline is the web-features project's label for "works in the current versions of Chrome, Edge, Firefox and Safari". **Newly available** means the last of them just shipped it. **Widely available** comes later, once it's been everywhere long enough that older versions have mostly aged out.

Everything below except the last section is Newly available. That's the "use it with a fallback" stage, not the "forget about it" stage.

<img src="/blog/css-that-went-baseline-in-2026-timeline.svg" alt="Timeline: in August 2026 Firefox 154 completed Baseline for text-box-trim and sibling-index and sibling-count. In September 2026 Firefox 155 and Safari 27 completed it for progress and alpha, and Safari 27 for sizes auto. Gap decorations shipped in Chrome 149 in June and are not Baseline">

*When each one crossed the line, per the web.dev monthly roundups.*

### text-box-trim

Text has space above the capitals and below the baseline that comes from the font's line height, not from your padding. That's why a button with equal padding top and bottom looks like it sits low.

```css
.button {
  text-box: trim-both cap alphabetic;
}
```

That trims the block to the cap height on top and the alphabetic baseline on the bottom, so the padding you set is the space you see. The [August roundup](https://web.dev/blog/web-platform-08-2026) puts it at Safari 18.2, Chrome 133 and then Firefox 154, which made it Baseline.

Fallback: none needed. Browsers without it render the text with normal leading, which is what you had before.

### sibling-index() and sibling-count()

These return an element's position among its siblings and how many siblings there are. The classic use is a stagger without one `:nth-child` rule per item:

```css
.list > li {
  transition-delay: calc(sibling-index() * 40ms);
}
```

Firefox 154 completed these in August too. Without support, the declaration is invalid and dropped, so put a plain value first:

```css
.list > li {
  transition-delay: 0ms;
  transition-delay: calc(sibling-index() * 40ms);
}
```

### progress()

`progress(value, start, end)` returns where a value sits between two others, as a number from 0 to 1. It's the missing half of `clamp()`: instead of clamping a length, you get a ratio you can feed into anything.

```css
.card {
  opacity: progress(100vw, 320px, 1200px);
}
```

That's the example from the [September roundup](https://web.dev/blog/web-platform-09-2026): fully transparent at a 320px viewport, fully opaque at 1200px, linear in between. Firefox 155 completed it, with Chrome having supported it since 138.

### alpha()

Relative color syntax already lets you take a color and change its alpha, but you have to spell out the channels:

```css
background: rgb(from var(--brand) r g b / 50%);
```

`alpha()` is the short form for the one thing people do most often:

```css
background: alpha(from var(--brand) / 50%);
```

Note the `from`. Without it, the value is invalid: in Chrome 159, `CSS.supports('color', 'alpha(from red / 50%)')` is true and `CSS.supports('color', 'alpha(red / 50%)')` is false. Firefox 155 and Safari 27 completed it in September.

This is the one where the fallback needs care. Because the value contains `var()`, the browser can't reject it while parsing. It accepts the declaration, then finds it invalid when computing it, and the property falls back to its initial value instead of to the line above. A "fallback first" pair silently loses the fallback. You can see it with a made-up function: `background: red; background: nosuch(var(--b));` computes to transparent, while the same pair without `var()` stays red. Use `@supports`:

```css
.overlay {
  background: rgb(from var(--brand) r g b / 50%);
}

@supports (color: alpha(from red / 50%)) {
  .overlay {
    background: alpha(from var(--brand) / 50%);
  }
}
```

The same trap applies to any new function you combine with a custom property, not just this one.

### sizes="auto"

If you've written `sizes` by hand for responsive images, you know it's a guess about layout that the CSS already knows. For lazy-loaded images, the browser can wait until layout and use the real rendered width:

```html
<img
  loading="lazy"
  srcset="photo-480.jpg 480w, photo-960.jpg 960w, photo-1600.jpg 1600w"
  sizes="auto, (max-width: 600px) 100vw, 600px"
  alt="..."
>
```

It only applies with `loading="lazy"`, which makes sense: an eager image is fetched before layout exists. The rest of the list after `auto` is the fallback for browsers that don't understand it. Safari 27 added support in September.

### Demo

Here's the visual ones rendered in one page. I only have Chrome to screenshot with, so this shows the syntax works, not that it renders identically in Firefox and Safari.

<img src="/blog/css-that-went-baseline-in-2026-demo.png" alt="Demo page rendered in Chrome 159: a default and a trimmed button, a stack of bars sized by sibling-index, two progress bars at 0.2045 and 0.659, three swatches made with alpha at 100, 50 and 20 percent, and a grid with column and row rules in the gaps">

*Each card prints `CSS.supports()` for its own declaration, which is the quickest way to catch a syntax mistake like a missing `from`.*

### Gap decorations aren't Baseline

The one people get excited about is gap decorations: `column-rule` and `row-rule` on grid and flex containers, so you can draw lines between cells without borders on the items.

```css
.grid {
  display: grid;
  gap: 1rem;
  column-rule: 1px solid #e5e5e5;
  row-rule: 1px solid #e5e5e5;
}
```

Chrome 149 shipped it in June. As far as I can tell from [caniuse](https://caniuse.com/wf-gap-decorations), Firefox and Safari still don't support it. It's Chromium only.

It's still usable, because it fails well. A browser that doesn't know `row-rule` ignores it and you get plain gaps. Use it where the lines are decoration, not where they're the only thing separating content.

<img src="/blog/css-that-went-baseline-in-2026-fallbacks.svg" alt="What older browsers do with each feature: text-box renders with normal leading, sibling-index and progress declarations are dropped so the previous value wins, alpha with var is invalid at computed time and needs supports, sizes auto falls back to the rest of the list, gap decorations render as plain gaps">

*What an older browser does with each one, and the fallback that matches.*

### How I'd adopt these

- `text-box` and gap decorations: just add them. The fallback is what you had.
- `sibling-index()` and `progress()` without custom properties: fallback declaration first.
- Anything with `var()` inside a new function: `@supports`.
- `sizes="auto"`: always keep the explicit list after it.

### What I haven't checked

I took the browser versions from the web.dev roundups and Chrome's release notes, not from testing each browser. The September roundup's text and support data disagree on whether `alpha()` arrived in Chrome 151 or 152. I didn't settle it, and it doesn't change the Baseline status.

The syntax in the demo works in Chrome 159. If Firefox or Safari parse something differently, the `CSS.supports()` check is the fastest way to find out.

Most of this I'd been working around for years. Now I just have to remember to stop.
