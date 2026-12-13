---
title: "The DOM was the fastest and the worst at drawing a grid"
description: A text-rendering spike for a GPU data grid where the DOM had the lowest CPU time per frame and dropped every frame. CPU time is not frame time.
path: /blog/dom-is-fastest-and-worst-grid-text
published: 2026-12-20T12:00:00.000Z
category: engineering
cover: /blog/dom-is-fastest-and-worst-grid-text.png
thumbnail: /blog/thumbnails/dom-is-fastest-and-worst-grid-text.png
---

<img src="/blog/dom-is-fastest-and-worst-grid-text.png" alt="DOM vs canvas: 1.2 ms of CPU per frame and 180 of 180 frames dropped, against 2.9 ms and zero dropped">

At 2,400 text cells per frame, the DOM was the cheapest option I measured. It took 1.2 ms of CPU per frame, less than half of what Canvas2D needed. It also dropped all 180 measured frames. Canvas2D dropped none.

Both numbers are true. This post is about how that happens, and why the column I'd normally trust was the one lying to me.

### The question

[gpu-components](https://github.com/aksharahegde/gpu-components) is a library of WebGPU-backed React data components: timeline, heatmap, scatter, graph, log viewer and, eventually, a data grid. The plan had text in two stages. A DOM overlay for up to about 400 labels, and a GPU glyph atlas once label counts went past that. The plan also said the atlas would be "needed when the DataGrid lands".

A grid viewport is about 40 columns by 60 rows, so 2,400 cells. That's six times the DOM budget and well under the point where an atlas usually pays off. It was also the riskiest thing on the roadmap. A glyph atlas means font rasterisation, packing, UV lookups and a shader, and the plan itself ranked "text rendering swallows the schedule" as its highest risk.

So before building one, I wrote a spike to find out whether the grid needed it at all. The full write-up is in [`spikes/grid-text-budget.md`](https://github.com/aksharahegde/gpu-components/blob/main/spikes/grid-text-budget.md).

### Three ways to draw the same cells

The harness runs in real Chromium through Playwright, at 1200×700, 40 columns. It throws away 60 warmup frames and measures 180. It sweeps 600, 1,200, 2,400 and 4,800 cells so the crossover is visible instead of guessed from one point.

Every cell's text and position change on every frame. A scrolling grid never redraws identical content, and a strategy that only wins on static text answers the wrong question.

- **`dom`**: a pool of absolutely positioned `<span>`s, updated with `textContent` and a `transform`. This is exactly what the plan proposed as its default ("keyed pooling with `transform`-only updates"), so it's a fair test, not a strawman.
- **`canvas2d`**: a 2D canvas over the GPU surface. `clearRect`, then one `fillText` per cell.
- **`atlas-packing`**: only the CPU half of an atlas. Per-glyph instance packing and the glyph-to-UV lookup, without the GPU draw. It's a floor, not an estimate.

Each frame's work is wrapped in `performance.now()`. Separately, the harness records the gap between `requestAnimationFrame` callbacks and counts a frame as dropped when that gap is more than 1.5 × 16.6 ms.

### The numbers

At the 2,400-cell reference:

| Strategy | CPU p50 | CPU worst | Dropped (of 180) |
|---|---:|---:|---:|
| dom | 1.2 ms | 2.4 ms | **180** |
| canvas2d | 2.9 ms | 3.6 ms | 0 |
| atlas-packing | 1.0 ms | 1.2 ms | 0 |

The sweep makes the DOM row worse, not better. At 600 cells it already dropped 106 of 180 frames. From 1,200 cells upward it dropped every one. Canvas2D stayed at zero dropped frames all the way to 4,800 cells, where it took 4.2 ms.

<img src="/blog/dom-is-fastest-and-worst-grid-text-sweep.svg" alt="Two bar charts over 600 to 4,800 cells. CPU time per frame is lower for the DOM than Canvas2D at every size. Dropped frames are 106 then 180 for the DOM and zero for Canvas2D at every size">

*The left chart says the DOM is cheaper. The right chart is what a user would notice.*

If you only read the CPU column, the DOM beats Canvas2D at every size. The spike puts it more bluntly than I would: "Anyone reading only the CPU column would conclude DOM is the fastest option. It is the worst one."

### Where the DOM's time went

The timer measured the right code. It just didn't measure where the DOM does its work.

Setting `textContent` and `style.transform` on 2,400 spans is cheap in JavaScript. Those assignments mostly record that something changed. The expensive part comes after the callback returns: style recalculation, layout for every changed text node, paint and composite. That's the browser's [rendering pipeline](https://web.dev/articles/rendering-performance), and none of it happens inside the `performance.now()` bracket.

<img src="/blog/dom-is-fastest-and-worst-grid-text-bracket.svg" alt="Two frame timelines. For the DOM, a short JavaScript block is timed, then long style, layout and paint blocks run outside the timer and push the frame past 16.6 ms. For Canvas2D, a longer JavaScript block contains all the drawing and the frame finishes well within budget">

*The DOM's JavaScript is fast because it defers the work. The bracket closes before the expensive part starts.*

Canvas2D is the opposite. `fillText` rasterises immediately, inside the callback, so the timer sees almost everything it costs. Its 2.9 ms looks worse on paper because it's honest.

That's the general lesson, and it's not specific to grids. A `performance.now()` bracket around a frame callback measures the JavaScript you wrote. It doesn't measure the frame. For anything that hands work to the browser to do later, which is most DOM updates, the number you get is a lower bound on the wrong thing.

### What the grid uses now

The verdict was a Canvas2D text layer, and no glyph atlas for v1. At 2.9 ms p50 and 3.6 ms worst, it fits inside a 16.6 ms frame with roughly 4.5× headroom. It also scales predictably: the gap between p50 and worst was 0.7 ms.

The atlas floor was about three times cheaper than Canvas2D, so an atlas would be faster. It just isn't needed at this size. "Faster than something that already fits with 4.5× headroom" is not a reason to build the hardest subsystem in the project. The atlas went from prerequisite to optimisation, and [GPUDataGrid v1](https://github.com/aksharahegde/gpu-components/tree/main/registry/grid) shipped without one. The GPU draws the backgrounds, striping, hover and conditional formatting in one pass. Text sits on a Canvas2D layer above it. The DOM draws nothing per cell.

The same sweep also checked the old ~400-label DOM budget. The DOM started missing frames somewhere between 400 and 600 labels, so the Timeline's existing cap was close to the real ceiling. A follow-up spike reached the same conclusion for the log viewer.

### What this cost, and what I didn't measure

Canvas2D text isn't selectable. You can't drag across a row and copy it, and screen readers see a picture. The project treats selectable label text as an accessibility requirement, so this is the real price of the decision. The spike flagged it before the grid was built, which is the only reason I'm comfortable with it. The grid that shipped answers it in three parts: the visible rows are mirrored into a real `<table>` in the accessibility tree, the focused row is drawn as selectable DOM text over the canvas, and a live region announces a row when it's selected. The canvas covers the remaining cells, which nobody was going to read one at a time anyway.

Things the spike didn't test:

- **Text quality.** Canvas `fillText` at high DPR and subpixel positioning weren't compared against an atlas. Crispness is the atlas's other argument, and it's still open.
- **RTL, IME and complex scripts.** Canvas2D handles these natively and an atlas wouldn't, which helps the verdict. It wasn't measured.
- **Other machines.** This is one browser on one hardware tier. The margin is wide enough that I don't expect the conclusion to flip, but the milliseconds aren't portable.

### If you're measuring rendering

Record two things for every frame, and read them together:

```ts
let last = performance.now();
function tick() {
  const now = performance.now();
  const delta = now - last; // frame-to-frame: includes style, layout, paint
  last = now;

  const t0 = performance.now();
  drawFrame();              // only your JavaScript
  const cpu = performance.now() - t0;

  record({ cpu, dropped: delta > 1.5 * (1000 / 60) });
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
```

The CPU number tells you what your code costs. The dropped count tells you whether the frame made it. When they disagree, the dropped count wins, and the disagreement is telling you that the work is happening somewhere you aren't timing. For more detail, a Performance panel trace shows the style and layout blocks directly.

This was the second time this project was misled by measuring the wrong quantity. The first was a benchmark that measured vsync instead of the runtime, which is a story for another post. Both are now written into the spike notes so the next person doesn't repeat them.

The DOM wasn't slow at JavaScript. It was slow at everything after.
