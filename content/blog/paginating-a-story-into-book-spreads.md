---
title: "Paginating a story into book spreads in the browser"
description: How Ink's book mode splits a long story into two-page spreads by measuring overflow in a hidden page, where that simple loop holds up, and the image bug a live check turned up.
path: /blog/paginating-a-story-into-book-spreads
published: 2027-01-02T12:00:00.000Z
category: engineering
cover: /blog/paginating-a-story-into-book-spreads.png
thumbnail: /blog/thumbnails/paginating-a-story-into-book-spreads.png
---

<img src="/blog/paginating-a-story-into-book-spreads.png" alt="Book spreads: paginating a story in the browser by measuring overflow in a hidden page, scrollHeight less than or equal to clientHeight plus 2">

[Ink](https://ink.akshara.dev) is a story site, and some of its stories run to thousands of words. In June I added a book mode ([#41](https://github.com/aksharahegde/ink/pull/41)): the story is laid out as two facing pages, and you turn them with arrow keys, taps or swipes. In July it went fullscreen ([#43](https://github.com/aksharahegde/ink/pull/43)).

The hard part isn't the page-turn animation. It's deciding where each page ends. The browser will happily lay out text in a box, but it won't tell you "the first 14 lines fit, start the next page here". CSS multi-column layout and paged media exist, but neither hands you separate, addressable pages you can put on the left and right of a spread and flip independently.

So `useBookPagination.ts` does it the blunt way. It puts content into an invisible page, asks the browser whether it overflowed, and backs off when it did.

### The measure page

The reader renders the story twice, both hidden. One copy is the full story, rendered once by Nuxt Content, offscreen at `left: -200vw`. The other is an empty "measure" element, exactly as big as one real page:

```css
.book-mode-reader {
  --book-page-height: 100svh;
  --book-page-width: calc((100vw - 18px) / 2); /* 18px is the spine */
}
```

Below 768px the width becomes `100vw` and the reader shows one page at a time. Same pagination, half the spread.

The whole algorithm rests on one comparison:

```ts
const fits = measure.scrollHeight <= measure.clientHeight + 2;
```

The measure has a fixed height and `overflow: hidden`. If the content inside it is taller than the box, `scrollHeight` grows past `clientHeight`. The `+ 2` gives it two pixels of slack. I read that as tolerance for rounding, since both properties are integers and line boxes often aren't, but nothing in the code or commits says why it's 2.

### The loop

Pagination walks the top-level blocks of the story (paragraphs, headings, images, rules) and copies them into the measure one at a time:

<img src="/blog/paginating-a-story-into-book-spreads-loop.svg" alt="Flow: blocks from the hidden source go through keep-together checks, are cloned into the measure page, and the scrollHeight check decides whether to take the next block or close the page; a block too tall on its own is split by words; closed pages become HTML strings in a pages array, shown two at a time on wide screens">

*One pass over the story. Every decision is a DOM mutation followed by a layout read.*

1. Clone the block into the measure.
2. If it still fits, move on to the next block.
3. If it doesn't, the page is done. Save the measure's `innerHTML` as that page's content, empty the measure, and put the block at the top of a new page.
4. If the block overflows even on an empty page, split it.

Each finished page is just an HTML string. The spread renders `pages[n]` on the left and `pages[n + 1]` on the right with `v-html`, and turning a page moves `n` by two.

Two rules sit in front of that loop, because a book that breaks in the wrong place looks broken even when every line fits.

**Headings stay with what follows.** If the next block is a heading, the loop gathers the heading (or a run of headings) plus the block after it, and checks whether the whole group fits. If not, it closes the page early. A chapter title alone at the bottom of a page is the classic mistake, and this avoids it.

**A chapter break stays with what precedes it.** Stories use `<hr>` between chapters. If the next block is an `hr`, the current block and the rule are checked together, so a rule never opens a page by itself.

Both checks use the same trick: append the clones, read `scrollHeight`, then restore the measure's previous `innerHTML`.

### Splitting a paragraph

Most paragraphs are shorter than a page, and those never split. They move whole to the next page. Only a paragraph that overflows an empty page gets split, and only if it's a `<p>`:

```ts
const words = (block.textContent ?? "").split(/\s+/).filter(Boolean);

for (const word of words) {
  chunk.push(word);
  measure.innerHTML = "";
  measure.appendChild(createTextClone(block, chunk.join(" ")));

  if (measure.scrollHeight <= measure.clientHeight + 2) continue;

  chunk.pop();
  // the chunk without this word becomes a page; start a new one with it
}
```

It adds one word at a time, re-measuring after each, and closes a page at the last word that fit. Splitting on whitespace works for Kannada as well as English, since words are space-separated in both.

It's simple, and it has real costs:

- **Inline formatting is lost.** The split uses `textContent`, and `createTextClone` sets text on a shallow clone of the `<p>`. Italics, bold or links inside a split paragraph come out as plain text.
- **The tail gets its own page.** Every chunk, including the last, is pushed as a full page and the measure is emptied after. So the end of a long paragraph sits alone on a page, and the next paragraph starts on a fresh one.
- **It's one forced layout per word.** Every iteration mutates the DOM and then reads `scrollHeight`, which makes the browser lay out the measure again. A 300-word paragraph is 300 layouts. I haven't timed it on a slow phone.

The bigger trade-off is the first rule: whole paragraphs move instead of breaking mid-paragraph. That leaves white space at the bottom of pages. On the first few spreads of one story at 1440×900, text pages ended with 114 to 198 px of empty space under the last paragraph. Real books break paragraphs across pages. This doesn't, unless it has to.

### When it runs again

Pagination is a pure function of content and page size, so anything that changes either has to rerun it:

- a `ResizeObserver` on the measure element (window resize, rotation)
- a `watch` on the reader's font size setting
- a `MutationObserver` on the hidden source
- a `load` listener on each image in the source

All of them go through `schedulePagination()`, which cancels any pending run and waits two animation frames before paginating, so layout has settled.

When a rerun changes the page count, the reader clamps the current page index into range. It keeps the page number, not your place in the text. Make the font bigger on page 20 and you're still on page 20, which is now earlier in the story.

### What a live check found

Before writing this, I checked book mode on a real story with a script. Headless Chrome at 1440×900, the story ಅರಳಗೋಡಿನ ಅಪ್ಪೆಮಿಡಿ, open book mode, wait five seconds, then step through every spread with the arrow key and compare each page's `scrollHeight` with its `clientHeight`.

It reported 45 pages, and 12 of them overflowed their box by more than 50 px, the worst by 791 px. Every one of those had an image on it. Here's the first spread:

<img src="/blog/paginating-a-story-into-book-spreads-clipped-image.png" alt="Ink book mode on a wide screen: the left page holds the cover illustration, the story title, a chapter heading and a second illustration that runs off the bottom of the page and is cut off; the right page is text">

*The left page got two illustrations and a heading. The second picture is cut off by the page's `overflow: hidden`.*

The cause is the images. The ones in the hidden source are `loading="lazy"`, and they sit offscreen in a `visibility: hidden` element. At the five-second mark, 0 of the 14 source images had loaded. They were measured before they had any real height, so the loop packed pages as if the pictures took no room. The `load` listeners that should trigger a rerun never fire, because those images never load.

To confirm it, the same script set every source image to `loading="eager"`, waited for all 14 to load, and nudged the source DOM so the `MutationObserver` reran pagination. The story came out at 53 pages, with no page overflowing by more than 50 px.

That's not shipped yet. The fix I'd make is to stop measuring until the images have dimensions: load the source copies eagerly and wait on `img.decode()`, or give every image `width` and `height` attributes so its box is right before a single byte arrives. The second also helps the normal scroll view.

### What I never verified

- **Smaller mismatches.** The measure element doesn't carry the same classes as a real page. In that check, a paragraph in the measure was 16 px with 20 px margins, and on the visible page 15.68 px with 28 px margins. A few text-only pages overflowed by 15 px, into the page padding. I didn't check those again after the image experiment.
- **Phones.** Everything above was at 1440×900, two pages per spread. I didn't run the single-page layout.
- **Speed.** No timing for long stories, font changes or the word-by-word split.

A measure page is only as honest as its resemblance to the real one.
