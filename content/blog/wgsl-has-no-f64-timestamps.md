---
title: "WGSL has no f64, so my timestamps lost a second"
description: A GPU timeline stored epoch timestamps as 32-bit floats and lost precision before the data reached the GPU. The fix was to subtract one number at pack time. My own spike also undersold how bad it was.
path: /blog/wgsl-has-no-f64-timestamps
published: 2026-08-31T12:00:00.000Z
category: engineering
cover: /blog/wgsl-has-no-f64-timestamps.png
thumbnail: /blog/thumbnails/wgsl-has-no-f64-timestamps.png
---

<img src="/blog/wgsl-has-no-f64-timestamps.png" alt="No f64 in WGSL: epoch seconds stored as f32 round to steps of 128 seconds, so the fix is to rebase to a dataset-local origin before narrowing">

Store `1772400001` in a `Float32Array` and read it back. You get `1772400000`. One second is gone, and nothing warns you.

That was how the timeline in [gpu-components](https://github.com/aksharahegde/gpu-components) handled time. Every span's start, as epoch seconds, went straight into 32-bit floats. Two spans a second apart could land on the same pixel. The plan had even flagged it in advance as "the single most likely source of subtle visual bugs". It shipped anyway.

### Why there's no easy way out

WGSL, the shading language for WebGPU, has `f32` and, behind an extension, `f16`. There is no [64-bit float type](https://www.w3.org/TR/WGSL/#floating-point-types). Whatever you put in a storage buffer for the shader to read as a float, it's 32 bits.

An `f32` has 24 bits of significand. That gives you about seven significant decimal digits, and the gap between neighbouring values grows with the number's size. Current Unix time in seconds is around `1.77e9`, which sits between 2³⁰ and 2³¹. In that range, adjacent `f32` values are 2⁷ = 128 apart.

So at epoch scale, a 32-bit float can only store multiples of 128 seconds. Two events up to two minutes apart can come out as the same number.

### Where the precision actually went

The obvious guess is "on the GPU". The real answer was earlier.

[`spikes/gpu-time-precision.md`](https://github.com/aksharahegde/gpu-components/blob/main/spikes/gpu-time-precision.md) traced it. `ingest.ts` stored absolute `start` and `duration` in a `Float32Array` as soon as the data arrived, and `TimelineComponent` passed the absolute viewport start and end straight into the viewport uniforms. So the narrowing happened at ingest, on the CPU. Hit-testing, label placement and bounds math were all working with rounded timestamps too, for no reason at all. JavaScript numbers are already 64-bit.

The spike measured the error with `Math.fround`, which applies exact `f32` rounding:

| Value (epoch seconds) | f32 error |
|---|---:|
| `1772400000` | 0 (exact, by coincidence) |
| `1772400000.000001` | −954 ns |
| `1772400000.001` | −1.00 ms |
| `1772400001` | −1.00 s |

### My spike undersold it

The spike summed this up as "roughly 1-second granularity". That's what the table shows, but the table only tried offsets up to one second. `1772400000` happens to be a multiple of 128, so every small offset rounds back down to it and the error looks like it tops out at one second.

Keep going and it doesn't:

```js
Math.fround(1772400063) - 1772400063; // -63
Math.fround(1772400064) - 1772400064; //  64
```

<img src="/blog/wgsl-has-no-f64-timestamps-steps.svg" alt="A number line with f32 values at 1772400000 and 1772400128. Timestamps at plus 1 second and plus 63 seconds round down to 1772400000; plus 65 seconds rounds up to 1772400128">

*Near today's epoch, f32 values are 128 seconds apart. The spike only tested the first second of that gap.*

At this magnitude, the worst case is 64 seconds in either direction. "Lost a second" is what one test value showed. The real granularity is two minutes. The fix below is the same either way, which is probably why nobody went back to the number, but the spike's summary is wrong, and I'd rather correct it here than repeat it.

### The fix: subtract one number, once

The [fix](https://github.com/aksharahegde/gpu-components/commit/a120b0a) has two parts.

First, keep 64-bit precision wherever there's no reason to drop it. `SpanBuffers.start` and `duration` became `Float64Array`. The CPU side now holds exactly what the caller passed in.

Second, narrow late, and narrow small numbers. `computeOrigin()` scans the dataset once for its earliest start. When spans are packed into the GPU buffer, that origin is subtracted before the value becomes an `f32`:

```ts
export function computeOrigin(spans: SpanBuffers): number {
  let origin = Infinity;
  for (let i = 0; i < spans.count; i++) {
    const s = spans.start[i]!;
    if (s < origin) origin = s;
  }
  return Number.isFinite(origin) ? origin : 0;
}
```

It's a real scan, not `start[0]`, because spans are sorted by track and then start, not by start alone. It runs once per dataset, when the `spans` prop changes, never per frame.

The part that's easy to miss: the viewport uniforms have to use the same origin. If the instance buffer holds "seconds since origin" and the viewport still says "epoch seconds", the shader is comparing two different time domains and nothing lines up. `TimelineComponent` computes `originTime` once and feeds it to both.

<img src="/blog/wgsl-has-no-f64-timestamps-rebase.svg" alt="Before: epoch seconds go into a Float32Array at ingest, and both the buffer and viewport uniforms carry 128-second steps. After: a Float64Array on the CPU, computeOrigin subtracts the earliest start at pack time, and both the instance buffer and viewport uniforms receive small offsets from the same origin">

*Before and after. Precision is lost when a large number becomes an f32, so the fix makes the number small first.*

The public API didn't change. `RawSpan` and `ViewportState` stay in the caller's absolute time. The rebasing lives entirely inside `ingest.ts` and `TimelineComponent`.

After rebasing, the error depends on how far a span is from the dataset's start, not on how far it is from 1970. The spike measured offsets up to one day:

| Offset from origin | f32 error |
|---|---:|
| 1 hour | 0 |
| 23h 59m 59s + 1 ns | −1.0 ns |
| 23h 59m 59s + 1 ms | −1.0 ms |

At the far edge of a 24-hour dataset, adjacent `f32` values are about 7.8 ms apart. That's thousands of times better than 128 seconds. It's also invisible at any zoom that actually shows 24 hours: on a 1920-pixel canvas, each pixel covers about 45 seconds.

### A NaN that blanked the canvas

Rebasing added a new way to fail. `computeOrigin` uses `s < origin`, and that comparison is false for `NaN`. A dataset of all-`NaN` starts leaves `origin` at `Infinity`, every `start - origin` becomes `NaN`, the `NaN` reaches the viewport uniform, and the whole canvas renders blank.

The guard at the end of `computeOrigin` covers the all-`NaN` case. The validating ingest path now goes further and drops rows with non-finite times, negative durations or out-of-range track indices, and reports how many it dropped and why. One bad row shouldn't be able to take out a chart.

### What rebasing doesn't fix

The error still grows with distance from the origin. If you zoom into a one-second window near the end of a multi-day trace, you're looking at values far from the origin, and the steps can get big enough to see.

Getting real precision at any zoom means rebasing to the viewport, not the dataset. That can't be done by subtracting a different origin in the shader, because the bits were already lost when the buffer was packed. The usual approach is to store each time as a pair of `f32`s, a high and a low part, and do compensated subtraction in the vertex shader against a high/low origin. It's the same double-float trick GIS renderers use for map coordinates.

It's also a buffer layout change, a shader math change and more per-instance memory, for a requirement no current component has. So it's written down as a v2 item and not built. The timeline is fine for traces up to about a day. Beyond that, I haven't tested where it starts to show.

### Try it yourself

You don't need a GPU to see this. Paste it into any browser console:

```js
const err = (x) => Math.fround(x) - x;
err(1772400001);            // epoch seconds: -1
err(1772400063);            // epoch seconds: -63
err(1772400063 - 1772400000); // rebased to an origin: 0
```

If you're sending timestamps to a shader, subtract something before you narrow. The 64 bits were fine. The trouble started when they became 32.
