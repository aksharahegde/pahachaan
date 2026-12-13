---
title: "How a pointer glow works with almost no JavaScript"
description: Inside nuxt-glow. The JavaScript writes two CSS variables per frame, and a duplicated layer with a radial-gradient mask does the drawing. Plus the layerX bug that broke it on positioned children.
path: /blog/glow-effect-with-almost-no-js
published: 2027-01-14T12:00:00.000Z
category: open-source
cover: /blog/glow-effect-with-almost-no-js.png
thumbnail: /blog/thumbnails/glow-effect-with-almost-no-js.png
---

<img src="/blog/glow-effect-with-almost-no-js.png" alt="Pointer glow: pointermove writes --glow-x and --glow-y, and a radial-gradient mask reveals a duplicated layer">

You've seen the effect. A grid of cards, and as the cursor moves across them, a soft light follows it, catching the borders and text of whichever card it passes over. The first way most people would build it is with JavaScript per card: listen for the mouse, work out where it is inside each card, and repaint something.

[nuxt-glow](https://github.com/aksharahegde/nuxt-glow) does almost none of that. On every frame the pointer moves, its JavaScript writes two CSS custom properties on one element. Everything else, including which part of which card lights up and what it looks like, is CSS.

The design isn't mine originally. It follows [React Glow](https://github.com/codaworks/react-glow) by Codaworks, which [vue-glow](https://github.com/aksharahegde/vue-glow), the plain Vue sibling of this module, credits in its README. I published the Nuxt module in December 2023, and the Vue version two days later. This post walks through how it works, using the current code, and the one bug that taught me the most about it.

### Two components, one contract

The module registers two global components:

- **`<GlowCapture>`** wraps an area and tracks the pointer inside it.
- **`<GlowElement>`** wraps anything that should glow.

They never talk to each other in JavaScript. The capture writes `--glow-x` and `--glow-y` on its own element. Custom properties inherit, so every glow element inside it can read them. That's the whole contract: two variables, set on one ancestor.

```html
<GlowCapture>
  <span>This won't glow</span>
  <GlowElement color="purple">
    <p class="text-black glow:text-glow/50 glow:bg-red-100">
      This will glow purple when the mouse is passed over
    </p>
  </GlowElement>
</GlowCapture>
```

### Writing the pointer position

Here is the entire tracking code in `GlowCapture.vue`:

```ts
const move = (e: PointerEvent) => {
  if (e.pointerType === "mouse") {
    requestAnimationFrame(() => {
      if (!elementParent.value) return;
      const rect = elementParent.value.getBoundingClientRect();
      elementParent.value.style.setProperty("--glow-x", `${e.clientX - rect.left}px`);
      elementParent.value.style.setProperty("--glow-y", `${e.clientY - rect.top}px`);
    });
  }
};
```

A few choices are packed in there:

- **`pointermove`, mouse only.** Touch and pen events are ignored. A glow that follows your finger and then sticks where you lifted it looks broken, so it simply doesn't run.
- **Passive listeners.** The handler never calls `preventDefault`, and saying so up front lets the browser keep scrolling smooth.
- **`requestAnimationFrame`.** The write happens right before the next paint, not in the middle of event handling.
- **Coordinates relative to the capture.** `clientX - rect.left` puts `0,0` at the capture's top-left corner, whatever is under the cursor.

On `pointerleave`, both properties are removed. Every place that reads them has a fallback of `-99999px`, so the light moves far off-screen instead of freezing at the last position.

### Rendering the slot twice

`<GlowElement>` is where the trick lives. It renders its slot two times:

```html
<div class="grid glow">
  <div :style="{ ...style, gridArea: '1/1/1/1' }">
    <slot />
  </div>
  <div class="glow-mask" :glow="true"
       :style="{ ...style, '--glow-color': color, gridArea: '1/1/1/1',
                 pointerEvents: 'none', mask, WebkitMask: mask }">
    <slot />
  </div>
</div>
```

Both copies are placed in the same grid cell with `gridArea: '1/1/1/1'`, so they sit exactly on top of each other and the wrapper sizes itself to fit them. No absolute positioning, no measuring. The second copy is the one that glows. It has `pointer-events: none` so clicks and hovers go through to the real content underneath, it carries a `glow` attribute, and it receives the `color` prop as `--glow-color`.

<img src="/blog/glow-effect-with-almost-no-js-layers.svg" alt="Three stacked layers: the base copy of the content, the glow copy styled with glow: utilities, and a radial-gradient mask centred on the pointer. Only the circle of the glow copy shows through on top of the base">

*Two copies in one grid cell. The mask decides how much of the top copy you see, and where.*

### The mask does the drawing

The top copy is masked by a radial gradient centred on the pointer:

```ts
const mask = computed(() => `
  radial-gradient(var(--glow-size) var(--glow-size)
    at calc(var(--glow-x, -99999px) - var(--glow-left, 0px))
       calc(var(--glow-y, -99999px) - var(--glow-top, 0px)),
    ${props.color} 1%, transparent 50%)
`);
```

A mask only cares about alpha. Where the gradient is opaque, the glow copy shows. Where it fades to transparent, you see the base copy underneath. The result is a circle of "glowing" content that follows the cursor, with a soft edge.

The position needs one correction. `--glow-x` is relative to the capture, but the mask is drawn relative to each glow element. So each element stores its own offset inside the capture as `--glow-left` and `--glow-top`, read from `offsetLeft` and `offsetTop`, and subtracts it. A `ResizeObserver` on the closest `.glow-capture` refreshes those offsets when the layout changes. `--glow-size` comes from the capture's `size` prop, 400px by default.

That's why one pair of variables can drive many cards. Each card does its own subtraction in CSS. The JavaScript doesn't know how many cards there are.

### Styling only the copy

The last piece is how you decide what the glow looks like. The module adds a Tailwind variant, `glow:`, that matches this selector:

```css
.glow-capture [glow] &
```

Only elements inside the `[glow]` copy match it. So `glow:bg-red-100` does nothing to the real content and turns the top copy's background red. The same markup, rendered twice, ends up styled two ways. There's also a `glow` color that resolves to the element's `--glow-color`, so `glow:text-glow/50` tints text with whatever colour you passed in.

If you want to see the layer without the mask, `<GlowElement debug>` turns the mask off. It's the quickest way to check your `glow:` styles.

### The bug that was layerX

For a long time, `move` didn't use `getBoundingClientRect` at all:

```ts
elementParent.value?.style.setProperty("--glow-x", `${e.layerX}px`);
elementParent.value?.style.setProperty("--glow-y", `${e.layerY}px`);
```

It was shorter. Then [issue #4](https://github.com/aksharahegde/nuxt-glow/issues/4) came in, titled "Glow stop working if pointer point on relative object".

`layerX` is [non-standard](https://developer.mozilla.org/en-US/docs/Web/API/MouseEvent/layerX), and for a positioned element it's measured from that element's top-left corner, not from the element you attached the listener to. Inside a card, that element is often whatever is directly under the cursor. Move over a child with `position: relative` and the origin jumps to that child. The glow lands somewhere else, or seems to vanish.

<img src="/blog/glow-effect-with-almost-no-js-layerx.svg" alt="Coordinate comparison. With layerX, hovering a position relative badge gives coordinates from the badge's corner, so the glow jumps to the top-left of the capture. With clientX minus the capture rect, the origin stays at the capture's corner and the glow stays under the cursor">

*Same cursor, two origins. layerX follows whatever positioned element is underneath. The rect follows the capture.*

The fix came from [webbrain-one in PR #10](https://github.com/aksharahegde/nuxt-glow/pull/10), and it's the code in the section above: read the capture's rect and subtract it from `clientX` and `clientY`. Those are standard, and their origin never changes with what's under the pointer. The issue was opened in September 2024. The fix was merged in August 2026, almost two years later.

### What it costs

Almost no JavaScript doesn't mean free. These are the trade-offs, as I see them now:

- **The DOM is doubled.** Every slot renders twice. Text, images and components inside a glow element all exist twice, including anything with side effects or an `id`. The overlay also has no `aria-hidden`, so a screen reader can find the content twice. That's an easy fix I should make.
- **Mouse only.** Touch users get the base content and no effect. I think that's right, but it's a choice.
- **Offsets assume the capture is the offset parent.** `offsetLeft` is relative to the nearest positioned ancestor. `GlowCapture` adds `relative` so it usually is. If you put a positioned wrapper between a capture and a glow element, I'd expect the glow to drift by that wrapper's offset. I haven't tested that case.
- **One rAF per event.** Each `pointermove` schedules its own frame callback. On a fast mouse that can mean more than one write per frame. They're cheap writes, but a single pending flag would avoid it.
- **Tests are thin.** The suite has one SSR smoke test that renders a fixture page. It says nothing about masks or coordinates. Issue #4 is exactly the kind of bug a browser test would have caught.

The interesting part of this module isn't the JavaScript. It's that the JavaScript stopped at two numbers and let CSS do the rest.
