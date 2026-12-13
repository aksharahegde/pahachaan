---
title: "My first benchmark measured vsync, not my runtime"
description: A WebGPU benchmark reported that my shared-device runtime was slower than the alternative. It had encoded nothing for 300 frames. How it happened, the two rounds after it, and the checks I now run on any frame benchmark.
path: /blog/my-benchmark-measured-vsync
published: 2026-12-21T12:00:00.000Z
category: engineering
cover: /blog/my-benchmark-measured-vsync.png
thumbnail: /blog/thumbnails/my-benchmark-measured-vsync.png
---

<img src="/blog/my-benchmark-measured-vsync.png" alt="Measured vsync: a benchmark whose p50 of 16.7 ms was the display refresh rate, because no frame did any work">

The first benchmark for [gpu-components](https://github.com/aksharahegde/gpu-components) said the core idea of the library was wrong. One shared GPU device came out slower than giving every component its own. The p50 frame time was about 16.7 ms.

That number should have been the giveaway. 16.7 ms is one frame at 60 Hz. The benchmark wasn't measuring my runtime. It was measuring how often the display refreshes, because for 300 frames the runtime did nothing at all.

### The bet being measured

gpu-components is a set of WebGPU React components: timeline, heatmap, scatter, grid and so on. Underneath them is one runtime with one rule: one device, one frame loop, one submit. Every component keeps its own `<canvas>`, but they share a `GpuRuntime`, and a `FrameScheduler` collects every component's compute passes, then every render pass, into one command encoder per tick.

The alternative is simpler. Each component creates its own `GPUDevice` and runs its own loop. The plan's first goal was to show the shared version is actually faster, and by the time I wrote the benchmark the runtime already existed. So [the decision record](https://github.com/aksharahegde/gpu-components/blob/main/apps/bench/results/decision-record.md) is honest about being retroactive: the architecture was chosen, and this was the check.

The scenario mounted two timeline components under one shared runtime, then two under independent runtimes, drove both with the same per-frame `invalidate()` call, and compared `requestAnimationFrame` intervals.

### The result that looked wrong

The first run reported the shared runtime's p50 as higher than two independent devices. The baseline file recorded it as "does not confirm the architectural bet as measured".

I didn't trust it, mostly because both numbers were so close to 16.7 ms. If two very different setups land on exactly the refresh interval, the likeliest explanation is that neither is doing enough work to matter.

### Three hundred empty frames

`GpuRuntime.invalidate()` marked every registered surface dirty. That's all it did.

The scheduler decided which components to draw with this filter:

```ts
const active = [...this.mounted.values()].filter(
  (m) => m.component.dirty || m.component.animating,
);
if (active.length === 0) return;
```

It checked the component, never the surface. A timeline starts with `dirty = true`, flips to `false` after its first `plan()`, and only goes back to `true` when `update()` is called. The scenario never called `update()`.

So frame one, inside the warmup, drew the timeline. Every frame after that found an empty `active` list and returned early. Nothing was encoded or submitted for all 300 measured frames, in either configuration. What was left was the browser calling `requestAnimationFrame` once per refresh.

<img src="/blog/my-benchmark-measured-vsync-empty.svg" alt="Flow: the harness calls invalidate, which marks surfaces dirty; the scheduler filter checks component.dirty or component.animating, both false after frame one, so tick returns early and the only thing measured is the rAF interval of 16.7 ms">

*invalidate() wrote to one flag and the scheduler read two others. The measured loop was empty by construction.*

And the "shared is slower" result? A single dropped frame in an otherwise idle 300-sample loop. Noise, read as a finding.

### Fixing it, and still seeing nothing

The [first fix](https://github.com/aksharahegde/gpu-components/commit/0bdf455) set `animating = true` on each mounted component, so the scheduler kept them in the active set and every frame went through the real encode and submit path. It also scaled the component count to 2, 4 and 8 instead of a fixed two.

Every configuration at every count tied at p50 16.700 ms with zero dropped frames.

That was expected, once I looked. The components had no data. The culling pass returns early with no spans, the draw has zero instances, and a 16-byte uniform write is nothing. Eight devices doing nothing is still nothing. The harness bug was fixed, and the benchmark still couldn't tell the two designs apart.

### Round two: real work, still a tie

The next round gave each component 2,000 real spans and drove every frame through `update()` with an oscillating viewport, so each tick wrote a real uniform, dispatched a cull compute pass and issued a non-empty indirect draw. Component counts went to 2, 8, 16 and 24, and a spot check went up to 48 independent devices.

Still tied at the vsync floor, at every count.

This is where the problem stopped being a bug and became the method. `requestAnimationFrame` intervals can't go below the refresh interval. If the total work in a frame stays well under 16.6 ms, both designs report 16.7 ms, however different their costs are. More payload and more devices didn't help because none of it got close to filling a frame. The record says it plainly: "the founding claim is still neither confirmed nor contradicted."

### Round three: time the GPU instead

The fix for a vsync floor is to stop measuring at the vsync layer. Round three built the runtime's profiler, which wraps vgpu's GPU timestamp queries, and reported GPU milliseconds per tick summed over every component, with the same payload and drive pattern as round two.

| Components | Shared GPU ms/tick | Independent GPU ms/tick | Ratio |
|---:|---:|---:|---:|
| 2 | 0.065 | 0.108 | 1.65× |
| 8 | 0.304 | 0.606 | 2.00× |
| 16 | 0.554 | 1.389 | 2.51× |
| 24 | 0.750 | 1.199 | 1.60× |

At two components the difference is within noise. From eight upward, the shared runtime cost clearly less GPU time across five runs. That's the first result in the whole investigation that actually answers the question.

It's also not tidy. The ratio widens up to 16 components and then narrows at 24, consistently across all five runs. I don't know why. It might be how the driver batches work across many devices on this machine, but that's a guess, and it's recorded as open.

### The bug was in the runtime too

Here's the part I like least. The harness fix in August set `animating = true` so the benchmark would do work. It didn't change the scheduler. `invalidate()` still did nothing useful for anyone else who called it.

Two weeks later, while chasing an unrelated report, a [scheduler fix](https://github.com/aksharahegde/gpu-components/commit/b57b8ee) found it again from the other side: the active filter "never consulted surface.dirty, so runtime.invalidate() was a no-op", and resizing a canvas on an otherwise clean component reconfigured the swapchain without ever drawing a new frame. The filter now reads:

```ts
(m) => m.component.dirty || m.component.animating || m.surface.dirty,
```

The benchmark had found a real bug on day one. I treated it as a benchmark bug and patched the benchmark.

### Checks I'd run on any frame benchmark

None of these are clever. All of them would have caught this earlier.

- **Be suspicious of the refresh interval.** If your p50 is 16.7 ms (or 8.3 ms on a 120 Hz screen), you're probably measuring the display. Real work rarely lands exactly on the frame boundary.
- **Prove the work happened.** Count encoded passes, draw calls or submits per measured frame and assert it's above zero. One counter would have shown 300 zeros.
- **Make the baseline do nothing on purpose.** Run an empty scenario. If your real scenario matches it, it's empty too.
- **Pick a clock below the floor.** rAF intervals can't show differences smaller than a frame. Use `performance.now()` around the synchronous work, or GPU timestamp queries for GPU work.
- **When the harness is wrong, check whether the product is too.** A harness that drives your code through its public API and gets nothing back is often telling you about the API.

### What this doesn't claim

The confirmed result is one machine, one browser (Chromium through Playwright, ANGLE on Metal), and a small workload with up to 24 components. It shows the direction: a shared device costs less GPU time than many devices doing the same work. It doesn't give a multiplier you can carry to other hardware, and it doesn't show whether the difference is big enough to drop frames in a real app.

Two rounds of a flat 16.7 ms taught me more about my benchmark than about my runtime. The third round finally measured the runtime.
