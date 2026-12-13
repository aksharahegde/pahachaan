---
title: "Kannada typography on the web"
description: Why Ink stopped using Noto Serif Kannada, how a font fallback generator kept the web font from loading at all, and what switching to Tiro Kannada with a unicode-range subset cost.
path: /blog/kannada-typography-on-the-web
published: 2027-01-01T12:00:00.000Z
category: engineering
cover: /blog/kannada-typography-on-the-web.png
thumbnail: /blog/thumbnails/kannada-typography-on-the-web.png
---

<img src="/blog/kannada-typography-on-the-web.png" alt="Kannada on the web: the font that ate the spaces. Noto Serif Kannada out, Tiro Kannada first in the stack with a unicode-range subset and no fallbacks">

On [Ink](https://ink.akshara.dev), the story site I run, one of the stories has the phrase ಫಾರೆಸ್ಟ್ ರೆಸ್ಟ್‌ಹೌಸ್‌ನಲ್ಲಿ, "at the forest rest house". It's two words. For a while the site rendered it as one.

Nothing was wrong with the text. The space was in the markdown, in the HTML and in the DOM. The font just drew it so narrow that the two words ran into each other. Most of the stories on Ink are in Kannada, most by Arun Hegde, so this wasn't one bad line. It was every paragraph.

This post is about how that happened, the second bug hiding under it, and why the fix was a different font, not a CSS tweak.

### Why the site needed a Kannada font at all

Ink's type is Libre Baskerville for body text and Playfair Display for headings, both from Google Fonts through `@nuxt/fonts`. Both are Latin-only. They have no Kannada glyphs, so for a Kannada story the browser was falling back to whatever it could find on the reader's machine.

In September I added Noto Serif Kannada ([9da899e4](https://github.com/aksharahegde/ink/commit/9da899e4)) as the second font in every stack:

```css
.reading-prose {
  font-family: "Libre Baskerville", "Noto Serif Kannada", ui-serif, Georgia, serif;
}
```

The idea was standard: Latin text matches the first font, Kannada has no glyphs there and falls through to Noto. The commit says it was so "complex Kannada conjunct clusters render correctly instead of depending on the browser's unpredictable font substitution".

It did neither of those things well, for two separate reasons.

### The missing space

Kannada writes a consonant with no vowel using a virama, the small hook ್. Lots of words end in one, especially English loanwords: ಫಾರೆಸ್ಟ್ is "forest", and it ends in ಸ್ಟ್. Put a space after a word like that and you have the case that broke.

With Noto Serif Kannada, the space after a word-final virama gets eaten. You can reproduce it without Ink. Here's the same string in both Google Fonts builds, rendered side by side in headless Chrome:

<img src="/blog/kannada-typography-on-the-web-noto-vs-tiro.png" alt="The phrase ಫಾರೆಸ್ಟ್ ರೆಸ್ಟ್‌ಹೌಸ್‌ನಲ್ಲಿ set in Noto Serif Kannada and in Tiro Kannada at 80px and at 19px. In Noto the gap after the first word is a sliver, and at 19px the two words read as one. In Tiro the space is clearly visible at both sizes">

*Same string, same sizes. At 80px Noto leaves a sliver. At 19px, Ink's body size, it reads as one word.*

At display size you can still find the gap if you look. At 19px, which is what `.reading-prose` uses (`1.1875rem`), you can't. ಫಾರೆಸ್ಟ್ ರೆಸ್ಟ್ reads as ಫಾರೆಸ್ಟ್ರೆಸ್ಟ್.

This isn't rare. The fix commit counted "~950 such spaces across the stories". A rough regex over the stories in the repo today (a virama, then a space, then another Kannada character) finds about 2,800. My regex is surely broader than whatever the commit counted, and there are more stories now, but either number means you hit it every few lines.

There's no CSS knob that fixes this cleanly. `word-spacing` would widen every space to rescue some of them, and the result would look wrong in all the lines that were fine. The glyphs are the problem, so the font had to change.

### The font that never loaded

While chasing the spaces, a worse problem turned up. Noto wasn't actually the font drawing most readers' Kannada. The web font never loaded.

`@nuxt/fonts` generates metric-matched fallback faces to reduce layout shift. It reads each `font-family` stack, takes the first family as the font, treats everything after it as fallbacks, and for each one writes an `@font-face` alias like `"Libre Baskerville Fallback: Noto Serif Kannada"` that points at `local("Noto Serif Kannada")` with size adjustments. Then it inserts those alias names right after the first family. In current versions you can see it in `transformCSS` in fontless, the library underneath `@nuxt/fonts`: the alias list is spliced in at the end of the first family.

So my stack, after the build, had a `local()` alias sitting ahead of the real web font.

<img src="/blog/kannada-typography-on-the-web-stack.svg" alt="Two font stacks. September: Libre Baskerville, then a generated Libre Baskerville Fallback alias pointing at a local Noto Serif Kannada, then the Noto web font, which is never reached. November: Tiro Kannada limited to the Kannada unicode-range, with everything else falling through to Libre Baskerville">

*Before and after. The generated alias sat between the Latin font and the Kannada web font.*

The commit's diagnosis is that those aliases "cover every codepoint and sat ahead of it in the stack, so Kannada was drawn by whatever the reader had installed locally". Which is exactly the "unpredictable font substitution" the September change was meant to stop. What a reader saw depended on their machine.

That made the two bugs hard to separate. The swallowed spaces only showed up for readers whose browsers ended up drawing with Noto. Everyone else got a different system font, with different problems.

### The fix

[PR #58](https://github.com/aksharahegde/ink/pull/58), merged on November 1, switched Kannada to Tiro Kannada and changed how it sits in the stack. This is the config now, comment included:

```ts
{
  // Not Noto Serif Kannada: it swallows the space after a word-final
  // virama (ಫಾರೆಸ್ಟ್ ರೆಸ್ಟ್ renders as one word). Listed first in the CSS
  // stacks; the kannada subset's unicode-range leaves Latin to the next
  // font. No metric fallbacks: those local() aliases cover every
  // codepoint and would shadow the Latin fonts and the web font itself.
  name: "Tiro Kannada",
  provider: "google",
  global: true,
  subsets: ["kannada"],
  weights: [400],
  styles: ["normal"],
  fallbacks: [],
},
```

Three changes, each doing one job:

- **A different font.** Tiro Kannada is a serif that spaces these words correctly, which is the whole point.
- **Tiro first, not second.** Every stack now starts with it: `"Tiro Kannada", "Libre Baskerville", ui-serif, Georgia, serif`, and the same with Playfair for headings. This only works because of the subset. The `kannada` subset's `@font-face` carries a `unicode-range`, so the browser uses Tiro only for codepoints in that range and hands everything else to Libre Baskerville. Latin text never touches Tiro.
- **`fallbacks: []`.** No metric aliases are generated for Tiro, so nothing can sit in front of it.

The production CSS on ink.akshara.dev today has Tiro's face with `unicode-range: U+951-952, U+964-965, U+B83, U+C80-CF3, …` and the stacks in that order. The range includes `U+200C-200D`, the zero-width non-joiner and joiner, which matters here: ರೆಸ್ಟ್‌ಹೌಸ್‌ನಲ್ಲಿ has two ZWNJs in it, and they stay with the Kannada font.

Putting the Kannada font first feels backwards if you're used to "Latin font first, script fallback after". With `unicode-range`, order stops being a priority list for all text and becomes a per-character lookup. The narrow-range font goes first, the general one after.

### What it cost

Tiro Kannada on Google Fonts ships one weight, 400, in regular and italic. Noto Serif Kannada has the full 100 to 900 range.

Ink's headings are set at `font-weight: 700`, and its pull quotes are italic. In Kannada, there's no real bold to draw, and the config only loads `styles: ["normal"]`, so the italic isn't loaded either. Unless `font-synthesis` is turned off, the browser fakes both: it smears the regular weight for bold and slants it for italic. I'd still take a fake-bold heading over body text that merges words.

Loading Tiro's italic is a one-line change. I haven't decided whether a real italic is worth another font file for pull quotes.

### What I never verified

- **Why Noto does it.** I know the space disappears with the Google Fonts build of Noto Serif Kannada in Chrome. I haven't dug into the font tables to see whether it's the virama's metrics, a missing kerning exception, or how a particular shaper handles it. I also haven't tested Safari or Firefox.
- **Who saw what.** Between September and November, which font a given reader got depended on what they had installed. I have no data on that. I only know the web font wasn't the one being used.
- **The exact count.** Roughly 950 is the commit's number, 2,800 is my regex. Neither is a careful linguistic count.

### Checking your own site

If you set a non-Latin script with `@nuxt/fonts`, or any tool that generates fallback faces, two checks are cheap.

First, look for aliases in your built CSS:

```bash
curl -s https://your-site.example/ | grep -o '/_nuxt/[^"]*\.css' | sort -u \
  | xargs -I{} curl -s https://your-site.example{} | grep -o '"[^"]* Fallback: [^"]*"' | sort -u
```

If a script font shows up after `Fallback:`, check where its alias lands in the stack.

Second, render the words that break, not a pangram. For Kannada, that's a virama-final word followed by a space, at your actual body size:

```html
<link href="https://fonts.googleapis.com/css2?family=Noto+Serif+Kannada&family=Tiro+Kannada&display=block" rel="stylesheet">
<p style="font: 19px 'Noto Serif Kannada'">ಫಾರೆಸ್ಟ್ ರೆಸ್ಟ್‌ಹೌಸ್‌ನಲ್ಲಿ</p>
<p style="font: 19px 'Tiro Kannada'">ಫಾರೆಸ್ಟ್ ರೆಸ್ಟ್‌ಹೌಸ್‌ನಲ್ಲಿ</p>
```

A font can have every glyph in the block and still get the spaces between them wrong.
