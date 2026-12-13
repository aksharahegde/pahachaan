---
title: "Porting a React component without touching the engine"
description: How I ported Fayaz Ahmed's robot-heads to Vue by keeping about 1,800 lines of framework-free renderer byte-for-byte and rewriting only the 167-line wrapper around it.
path: /blog/porting-react-without-touching-the-engine
published: 2027-01-17T12:00:00.000Z
category: open-source
cover: /blog/porting-react-without-touching-the-engine.png
thumbnail: /blog/thumbnails/porting-react-without-touching-the-engine.png
---

<img src="/blog/porting-react-without-touching-the-engine.png" alt="Porting robot-heads to Vue: the framework-free engine is kept as is and only the component wrapper is rewritten">

[robot-heads](https://github.com/fayazara/robot-heads) is a React library by [Fayaz Ahmed](https://x.com/fayazara). It draws glossy, TV-headed robots with LED-matrix faces that show what an agent is doing: idle, thinking, searching, listening, speaking, working, happy, error, sleeping. Four head shapes, a springy antenna, a light on top that changes with the state. All of it is drawn on a 2D canvas, with no WebGL and no runtime dependencies.

I wanted it in Vue. The obvious way to port a component is to read it top to bottom and rewrite it in the other framework's idioms. With this library that would have meant rewriting a lighting model, a mesh builder and a spring simulation I didn't write and had no reason to change.

So I set one rule for [robot-heads-vue](https://github.com/aksharahegde/robot-heads-vue): don't touch the engine. Find the part that is actually React, rewrite only that, and copy everything else as is.

### What is actually React in robot-heads

Not much, it turns out. At version 0.3.0, the upstream `src/` has one React file, `RobotHead.tsx`, at 178 lines. Everything that makes the robot look like a robot lives in `src/tv/`, and none of it imports React:

- `geometry.ts` builds the shell, ears and antenna collar as quad meshes. One builder makes every shape, by growing a convex polygon of corner centres by a corner radius.
- `light.ts` is the studio lighting maths.
- `faces.ts` draws the LED faces for each state.
- `sim.ts` is the motion: pose, blinks, hops, the antenna as a damped spring.
- `render.ts` projects and lights the quads every frame and draws the plates, glass and LEDs.

Next to those sit `ticker.ts`, a shared animation loop, and `color.ts`, a colour parser. Neither knows about React either.

That split is the reason the port was possible without a rewrite. Fayaz kept the renderer framework-free, and the React component is a thin adapter: it holds props, owns a canvas, subscribes to the loop and calls `renderer.draw()`.

### What I kept byte-for-byte

The five `src/tv/` files add up to 1,813 lines. In the Vue port they are identical to upstream at the 0.3.0 release. I checked that with a plain `diff` against Fayaz's repository at that commit, and `ticker.ts` and `color.ts` come out identical too.

<img src="/blog/porting-react-without-touching-the-engine-layout.svg" alt="Layout of the port: geometry, light, faces, sim, render, ticker and color copied unchanged from robot-heads 0.3.0; only RobotHead.tsx (178 lines) replaced by RobotHead.ts (167 lines), plus new tests and a Vue playground">

*What crossed over unchanged, and the one file that didn't.*

Keeping them untouched has a practical payoff beyond saving work. Any bug I find in the renderer is a bug in the original, so the fix belongs upstream, not in a fork that has quietly drifted. And when upstream changes the engine, bringing that over should be a file copy followed by a test run, not a merge.

### What I rewrote

The wrapper became `src/RobotHead.ts`, a `defineComponent` with a render function, at 167 lines. It does the same job as the React file, and most of the work was translating idioms rather than logic:

<img src="/blog/porting-react-without-touching-the-engine-mapping.svg" alt="Mapping from React to Vue: forwardRef to the canvas becomes expose of a canvas ref; per-prop useRef mirrors become reading props directly; setState during render becomes a synchronous watch; useId becomes a module counter; spreading rest props becomes attribute fallthrough; useEffect with a dependency array becomes a post-flush watch">

*The React idioms and what replaced them in Vue.*

A few of these are worth a sentence each.

**Props instead of ref mirrors.** The React version keeps `speedRef`, `interactiveRef`, `shadowRef` and `antennaRef`, each updated on every render, so the animation callback reads current values without being resubscribed. In Vue, `props` is reactive and the callback can read `props.speed` directly. Those mirrors simply disappear.

**State changes go through a synchronous watch.** React calls `sim.setState()` during render. Vue has no equivalent spot, so the port watches the normalised state with `flush: 'sync'` and hands it to the sim the moment it changes.

**Restarting the loop.** React's effect depends on `[still, size, stateKey, shapeKey, color, ...]`. The Vue port watches the same list with `flush: 'post'` and calls `start()`, which stops the old subscription and either paints a still frame or subscribes again.

**The seed.** Each head gets a seed so blinks and glances in a row of robots don't line up. React hashes `useId()`. The port hashes a module-level counter instead.

**Attributes.** React spreads `...rest` onto the `<span>` and chains `onClick` by hand. In Vue, attributes fall through to the root element on their own, so `class`, `style`, `@click` and a custom `aria-label` all work without any code.

### The shared ticker came along for free

One part I didn't have to think about at all is the loop. `ticker.ts` runs one `requestAnimationFrame` loop for every head on the page. Each head subscribes and gets the seconds since the last frame:

```ts
function loop(now: number) {
  frame = 0;
  const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
  last = now;
  subscribers.forEach((fn) => fn(dt));
  if (subscribers.size) frame = requestAnimationFrame(loop);
}
```

The loop stops when the tab is hidden or the last head unsubscribes, and `dt` is clamped to a tenth of a second so a head doesn't leap after the tab comes back. Heads of the same shape and size also share baked textures. Because the file has no framework in it, the Vue component subscribes in `start()` and unsubscribes in `onBeforeUnmount`, and all of that behaviour comes with it.

### Tests the original didn't have

Upstream has no test suite. The port adds two vitest files. `tests/core.test.ts` covers the colour parser, the exported shape and state lists, a deterministic sim for a given seed, and that a poke makes the head hop and show its happy face. `tests/component.test.ts` mounts the component with a stubbed canvas and a fake `requestAnimationFrame`, and checks the things the wrapper owns: the `size` × `size` box and its label, attribute fallthrough, the exposed canvas, fallbacks for unknown shapes and states, that two heads share one loop and the loop stops on unmount, and that `paused`, a zero speed and reduced motion draw a still frame without starting a loop.

These tests are deliberately about the wrapper. They don't try to check what a robot looks like. The renderer is Fayaz's, and the only promise the port makes about it is that it hasn't changed.

### Credit

The engine being someone else's code is the whole premise, so the attribution says so everywhere it can. The LICENSE file is MIT and still reads "Copyright (c) 2026 Fayaz Ahmed". The README opens by calling the library a port of his original and says the renderer, lighting, faces and motion are his code, unchanged. `package.json` lists him under `contributors`. The playground credits me in the header and him under the usage snippet.

<img src="/blog/porting-react-without-touching-the-engine-playground.jpg" alt="The robot-heads-vue playground: a blue TV-headed robot in the idle state, shape picker on the left, colour, antenna and speed controls on the right, a row of all nine states along the bottom, and a credit line reading Port of robot-heads by Fayaz Ahmed">

*The Vue playground. The credit to the original sits under the usage snippet.*

### Where it lags

A port that copies its engine is only as current as its last copy.

- **It's behind upstream.** robot-heads 0.4.0 shipped in late November with a `static` prop, which faces straight ahead with the head level, and a new thinking face. The Vue port is still on the 0.3.0 engine and doesn't have either.
- **The ref API differs.** In React, a `ref` reaches the `<canvas>`. In Vue, a template ref reaches the component and the canvas is at `.canvas`. That's a Vue convention, but code moving between the two will notice.
- **`overflow: hidden` clips hops.** Motion draws outside the `size` box on purpose, like a `box-shadow`, so a parent that clips will cut off a jump. That's inherited behaviour, documented in both READMEs.
- **Housekeeping.** There's an empty `rangler.jsonc` in the repo root, a typo'd sibling of `wrangler.jsonc`, and the playground's custom domain is still a comment in that file.

### Where it stands

robot-heads-vue 0.3.0 is on npm as `robot-heads-vue`, published on October 12, the same day as the first commit. The playground is at [robot-heads-vue.akshara-dt.workers.dev](https://robot-heads-vue.akshara-dt.workers.dev), and the source is at [aksharahegde/robot-heads-vue](https://github.com/aksharahegde/robot-heads-vue) under MIT. Catching up to 0.4.0 is the next thing, and if the rule holds, most of it should be a copy.

Most of the port was deciding what not to write.
