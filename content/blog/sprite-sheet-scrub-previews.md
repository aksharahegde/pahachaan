---
title: "Scrub previews without a video pipeline"
description: How the Screendrop Worker gives recordings hover-scrub thumbnails with one sprite-sheet JPEG, five numbers of grid metadata, and a WebVTT file generated per request on a Cloudflare Worker.
path: /blog/sprite-sheet-scrub-previews
published: 2026-11-23T12:00:00.000Z
category: engineering
cover: /blog/sprite-sheet-scrub-previews.png
thumbnail: /blog/thumbnails/sprite-sheet-scrub-previews.png
---

<img src="/blog/sprite-sheet-scrub-previews.png" alt="Scrub previews: one sprite sheet, five numbers of grid metadata and a WebVTT file generated on a Cloudflare Worker">

Hover over the progress bar on a decent video player and a small frame shows up above your cursor. It looks like a tiny feature. The usual way to build it is not tiny: decode the video, grab a frame every few seconds, tile them into images, write an index, and store all of it. That's a job for a transcode pipeline, and a Cloudflare Worker can't run ffmpeg.

The Screendrop Worker gets those previews anyway, with one JPEG and five numbers.

First, credit. This isn't my code. [Screendrop](https://github.com/fayazara/Screendrop) is an open-source macOS screenshot and screen recording app by [Fayaz Ahmed](https://github.com/fayazara), and the [Screendrop Worker](https://github.com/fayazara/screendrop-worker) is its self-hosted backend. I imported a copy into my account as [screendrop-worker-d2](https://github.com/aksharahegde/screendrop-worker-d2) to read it properly. It has a single "source repo import" commit, so everything below is a study of his design, read from source. I haven't changed it, and I'm not reporting numbers from running it.

### Where the frames come from

The trick is that the Worker never looks at the video at all.

When the app finishes a recording, it uploads the file to R2. Then, in a second request, it sends what the README calls sidecar assets: a poster frame, a title, the on-device transcript, and a scrub-preview sprite sheet. The README is explicit that this second request is best effort: "the page works without them and upgrades as they land".

So the frames are rendered on the Mac, where the video already exists and decoding is cheap. The server's job shrinks to storing a JPEG and doing arithmetic. That's the whole idea. Push the media work to the client that already has the media, and keep the edge function boring.

The upload handler in `src/routes/api/assets.$id.ts` accepts the sprite only as a pair with its metadata:

```ts
// A storyboard is only useful with its grid metadata, so the
// sprite and meta are accepted as a pair.
const storyboard = formData.get("storyboard")
const storyboardMetaRaw = formData.get("storyboard_meta")
```

A sprite without metadata gets a `400`. A sprite over 12 MiB gets a `413`. Otherwise the JPEG goes to R2 at `uploads/<id>/storyboard.jpg`, and the metadata goes into the upload's row in D1 as a JSON string.

### Five numbers describe the whole sheet

The metadata is the interesting part, because it's so small. From `src/lib/storyboard.ts`:

```ts
export interface StoryboardMeta {
  tileWidth: number
  tileHeight: number
  columns: number
  /** Seconds of video each tile covers. */
  interval: number
  count: number
}
```

The README's example request sends `{"tileWidth":160,"tileHeight":104,"columns":6,"interval":2,"count":37}`. Read that as: 37 frames, one every 2 seconds, each 160×104, laid out six to a row. That's seven rows, a 960×728 image, covering 74 seconds of video. Nothing else needs to be stored. Every tile's position can be derived from its index.

<img src="/blog/sprite-sheet-scrub-previews-grid.svg" alt="A sprite sheet as a 6-column grid of 160 by 104 tiles. Tile index 13 sits at column 1, row 2, so its offset is x 160, y 208, and it covers 26 to 28 seconds of video">

*One JPEG, one grid. Tile 13 is column 13 % 6 = 1, row floor(13 / 6) = 2, and covers seconds 26 to 28.*

Because the metadata arrives from a client over the network, `parseStoryboardMeta` treats it as untrusted JSON. Every field must be a positive finite number, or the whole thing is rejected. Sizes and counts are rounded to integers, `columns` is forced to at least one, and `interval` is left fractional so a tile can cover 1.5 seconds if the app wants. It's a few lines, and it means a bad payload can't turn into a division by zero or a `NaN` in a URL later.

### Turning a grid into WebVTT

Players don't read custom JSON. The common format for scrub thumbnails is a WebVTT file where each cue's text is an image URL with an `#xywh` media fragment pointing at one tile. Mux documents it in its [timeline hover previews guide](https://www.mux.com/docs/guides/create-timeline-hover-previews), and the code comment calls it "the Mux format".

The Worker generates that file from the five numbers:

```ts
for (let index = 0; index < meta.count; index++) {
  const start = index * meta.interval
  if (start >= totalDuration) break
  const end = Math.min((index + 1) * meta.interval, totalDuration)
  const x = (index % meta.columns) * meta.tileWidth
  const y = Math.floor(index / meta.columns) * meta.tileHeight
  lines.push(`${vttTimestamp(start)} --> ${vttTimestamp(end)}`)
  lines.push(`${spriteUrl}#xywh=${x},${y},${meta.tileWidth},${meta.tileHeight}`)
  lines.push("")
}
```

For the example above, cue 13 comes out as:

```text
00:00:26.000 --> 00:00:28.000
https://<your-worker>/api/storyboard/<id>#xywh=160,208,160,104
```

If the upload has a recorded duration, it wins over `count × interval`, and the last cue is clipped to it.

The detail I like is that this file is never stored. `GET /api/storyboard-vtt/:id` reads the metadata row, takes the origin from the incoming request, and builds the VTT on the spot. The comment gives the reason: "so the sprite URL always matches the serving origin". A self-hosted deploy might start on a `workers.dev` subdomain and move to a custom domain later. A stored VTT would keep pointing at the old host. A generated one can't.

<img src="/blog/sprite-sheet-scrub-previews-flow.svg" alt="Flow: the macOS app renders a sprite and grid metadata and posts them to the Worker; the JPEG goes to R2 and the metadata to D1; on request the Worker builds a thumbnails WebVTT from the metadata and the request origin; the player reads the VTT and crops tiles from the sprite, and the transcript panel reads the metadata directly">

*Video never touches the Worker. It stores a JPEG and a row, and turns the row into text when asked.*

### The player side is one track element

On the share page, the player is Video.js v10. Wiring the previews in is a single `<track>` inside the video element, in `src/components/video-player.tsx`:

```tsx
{thumbnailsUrl && (
  <track kind="metadata" label="thumbnails" src={thumbnailsUrl} default />
)}
```

That's the convention Video.js [documents for timeline thumbnails](https://videojs.org/docs/framework/html/how-to/show-timeline-thumbnail-previews): a metadata track labelled `thumbnails`, whose cues it uses to crop frames out of the sprite. No player plugin, no custom hover code. The share page only passes `thumbnailsUrl` when the upload has a storyboard, so older uploads or a failed sidecar request just mean no previews.

### Same sheet, second consumer

The sprite earns its keep a second time. The transcript panel shows a frame preview when you hover a timestamp, and it doesn't go through the VTT at all. It reads the same metadata and does the math in CSS:

```ts
const index = Math.min(Math.floor(time / meta.interval), meta.count - 1)
const column = index % meta.columns
const row = Math.floor(index / meta.columns)
const scale = PREVIEW_WIDTH / meta.tileWidth // 176px wide previews
```

The result is a `background-image` of the sprite, scaled with `background-size`, and shifted with `background-position` to the right tile. The comment says it best: "no per-frame requests, just background-position". Once the browser has the one JPEG, every hover is free.

So one image serves two features through two different paths: a VTT for the player, which wants a standard format, and raw metadata for a component the app controls end to end.

### What I'd watch

This is a design I'd copy, but reading it closely turned up a few edges worth knowing about.

- **Immutable caching on fixed keys.** Both the sprite and the VTT are served with `cache-control: public, max-age=31536000, immutable`. The sprite lives at a fixed R2 key per upload. If the app ever re-sent a storyboard for the same upload, R2 would hold the new image, but browsers and caches that already fetched the old one would be told it never changes. For a write-once screen recording that's probably fine. If sidecars can be resent, a version in the URL would be safer.
- **The tail of a long video.** The two consumers disagree at the end. The VTT loop stops after `count` tiles, so if a recording runs longer than `count × interval`, the last stretch has no cue and no preview. The transcript panel clamps to the last tile instead, so it keeps showing that frame. Small, but it's the kind of mismatch you get whenever two code paths derive the same thing.
- **The sheet has a ceiling.** Uploads cap the sprite at 12 MiB. One sheet scales with recording length, so a very long recording forces the app to either sample less often or shrink tiles. That's the price of keeping it to one file.
- **What I didn't check.** I read this from source. I haven't deployed it, so I can't tell you how it feels on a real recording, how big the app's sprites usually are, or how Video.js v10 handles a missing cue at the tail. Those would be the first things I'd look at with a real upload.

If you want to see the format for yourself on any deploy, the VTT is a public `GET`:

```bash
curl -s https://<your-worker>/api/storyboard-vtt/<upload-id> | head -8
```

The best part of this feature is everything it doesn't need: no ffmpeg, no queue, no thumbnail table. Just a picture and the five numbers that explain it.
