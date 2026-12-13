---
title: "DOM-to-PNG export in practice"
description: How simpleposty turns a styled div into a social media image, why it switched from dom-to-image to modern-screenshot, why remote images become data URLs first, and the aspect-ratio bug its README still lists.
path: /blog/dom-to-png-export-in-practice
published: 2027-02-06T12:00:00.000Z
category: engineering
cover: /blog/dom-to-png-export-in-practice.png
thumbnail: /blog/thumbnails/dom-to-png-export-in-practice.png
---

<img src="/blog/dom-to-png-export-in-practice.png" alt="DOM to PNG: a styled preview div captured by modern-screenshot and downloaded as a platform-sized PNG">

The README for [simpleposty](https://github.com/aksharahegde/simpleposty) still has a to-do list. One item on it reads, in full:

> Aspect ratio issue.

No detail, no issue link. I wrote it in December 2023 and never came back to it. Reading the code again, that one line describes the whole problem with exporting HTML as an image: the PNG you download is not quite the thing you were looking at.

simpleposty is a small Nuxt 3 tool for making social media images. You type a title and a description, pick a solid color, a gradient or a photo as the background, choose a platform like X or Instagram, and download a PNG at that platform's size. It was built between December 13, 2023 and January 4, 2024, in 23 commits. This post is about the export, since that's the only part that was actually hard.

### What the export has to do

The image is just a `div`. It has an id of `post-preview`, a background from inline styles, a heading, a paragraph and an optional avatar badge in the corner. Everything you configure on the left changes that div's styles.

Exporting means taking that live, styled DOM node and producing a PNG file at an exact pixel size, like 1200×675 for an X post or 1080×1920 for an Instagram story. Browsers don't offer this directly. Libraries like dom-to-image and modern-screenshot do it by cloning the node, inlining its computed styles, fonts and images, wrapping the result in an SVG `foreignObject`, and drawing that onto a canvas.

That approach has two consequences that shaped everything else. Every image the node references has to be fetched and embedded, and the node gets laid out again during capture, which means it can come out different.

### Version one: a PNG on every change

The first version used dom-to-image, and it took the safest possible route. The real `#post-preview` div lived inside a hidden wrapper, sized to the target platform's exact width and height. Every time the config changed, a deep watcher waited 300 ms, then rendered that node to a PNG and put it into an `<img>` tag. What you saw on screen was the exported image.

```ts
// before 0d7e7a8, in Preview.vue
setTimeout(() => {
  domtoimage
    .toPng(document.getElementById("post-preview"), getImageOptions())
    .then((dataUrl) => {
      convertedPreview.value = dataUrl;
    });
});
```

The download button just saved `convertedPreview`. Preview and export couldn't drift apart, because they were the same bytes.

The cost was a full DOM-to-canvas render on every edit. Typing a title meant re-rasterising a 1200×675 image after each pause, and a 2560×1440 YouTube channel art image is much heavier still.

### Version two: live DOM, render on download

Commit [0d7e7a8](https://github.com/aksharahegde/simpleposty/commit/0d7e7a8), titled "feat - seo, replaced dom-to-img with modern-screenshot for export", changed both the library and the design. The preview became the live div itself, shown inside a `w-full h-[500px]` box. The PNG is only produced when you click Download:

```ts
const download = () => {
  domToPng(
    document.querySelector("#post-preview"),
    getImageOptions(postConfig.value.platform)
  ).then((dataUrl) => {
    const link = document.createElement("a");
    link.download = getFilename();
    link.href = dataUrl;
    link.click();
    link.remove();
  });
};
```

`getImageOptions` returns `{ width, height }` for the selected platform and image type, and the filename is `${platform}_${imageType}.png`.

This is cheaper and the preview responds immediately. It also quietly broke the guarantee version one had. The thing on screen is now a 500 px tall box, and the thing in the PNG is a node re-laid out at whatever size the platform needs. I'll come back to that.

<img src="/blog/dom-to-png-export-in-practice-versions.svg" alt="Two export designs compared. Version one renders a hidden node at the target size to PNG on every config change and shows that PNG as the preview. Version two shows the live div in a 500 pixel box and renders a PNG at the target size only on download">

*Version one paid for a render on every edit and got preview equals export. Version two renders once and gives that guarantee up.*

### Pin remote images before the screenshot

Photo backgrounds came from a random image endpoint, `source.unsplash.com`, either fully random or by keyword. simpleposty never puts that URL into the CSS. It fetches the image first and turns it into a data URL:

```ts
export const useFetchImage = async (imageUrl: string) => {
  const response = await fetch(imageUrl);
  const blob = await response.blob();
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
};
```

The background then becomes `url(data:image/jpeg;base64,...)`. There are two reasons this matters for export.

First, a random endpoint is allowed to answer differently every time it's asked. If the preview's CSS pointed at the random URL and the screenshot library fetched it again during capture, the PNG could contain a different photo from the one on screen. A data URL pins the bytes once.

Second, the capture has nothing left to fetch. Any image the library has to fetch during capture is a cross-origin request at the worst possible moment, and the [modern-screenshot README](https://github.com/qq15725/modern-screenshot) itself warns that some embedding will fail because of CORS. With a data URL, a network problem shows up when you pick the photo, not when you click Download.

The same commit that switched libraries also routed keyword search through this path. Before it, the random button fetched a data URL, but the search box emitted the raw Unsplash URL straight into the config. After it, both go through `getImage()`, which calls `useFetchImage`.

There's one thing it doesn't do: check the response. `useFetchImage` never looks at `response.ok` or the content type. Unsplash [deprecated the Source endpoint in 2021 and began switching it off in June 2024](https://unsplash.com/documentation/changelog). When I requested `https://source.unsplash.com/1600x900/?black` while writing this, it returned a `503` with an HTML body. simpleposty would happily turn that error page into a `data:text/html` URL and use it as a background image, which renders as nothing.

### Platform sizes as a table

The sizes live in one object in `constants/image.ts`:

```ts
const SOCIAL_MEDIA_IMAGE_SIZES = {
  x: {
    post: { width: 1200, height: 675 },
    banner: { width: 1500, height: 500 },
  },
  instagram: {
    post: { width: 1080, height: 1080 },
    story: { width: 1080, height: 1920 },
  },
  // linkedin, facebook, pinterest, youtube...
};
```

`useImageTypes` turns a platform's keys into the tabs above the preview (`cover_photo` becomes "cover photo"), and the export reads the same entry. Adding a format is one line, and nothing else has to know it exists. Profile picture sizes are in there but commented out.

That part I'd keep. The catch is that the numbers are a snapshot of what the platforms recommended in late 2023. I haven't checked them against current guidance for this post, and platforms do change them.

### The aspect-ratio issue, as far as I can read it

Here's the mismatch. modern-screenshot's options file describes `width` and `height` as "Width in pixels to be applied to node before rendering", and the same for height. So on download, the library takes the cloned node, sets it to 1200×675 or 1080×1920, and lays it out again.

The preview box is the full width of the right column and 500 px tall. The text uses fixed pixel sizes from a slider: 38 px for the heading by default, two thirds of that for the paragraph. Nothing in the preview is sized relative to the target frame.

So the same 38 px heading wraps one way in a wide, short preview box and another way in a 1080 px wide, 1920 px tall story. On a 2560×1440 channel art export the text comes out small. The badge stays pinned to the bottom right, wherever that is. The proportions you arranged by eye aren't the proportions you get.

<img src="/blog/dom-to-png-export-in-practice-aspect.svg" alt="The same preview content shown in a wide 500 pixel tall preview box and re-laid out as a 1080 by 1920 story export: fixed pixel text wraps differently and the composition changes">

*Same node, two layouts. Fixed pixel sizes don't scale with the frame, so the export reflows.*

The repo has traces of attempts at this. `useAspectRatio` computes a fit-inside scale, but multiplies the container's dimensions instead of the original's, so it returns the wrong size. `useFontSize` scales text from the frame, but sets `currentHeight` to the width. Neither is called anywhere since the switch. `Preview.vue` measures `previewDivSize` on mount and never reads it again. I can't tell from the commits whether those were abandoned because they were wrong or because the to-do list moved on. Probably both.

That's my reading of the code, not a reproduced bug. The live site no longer serves the app, so I didn't export images to compare.

### What I'd change

Make the preview the right shape, then change resolution instead of layout. Give the preview box the target aspect ratio, size text relative to that box, and export with `scale` instead of `width` and `height`. modern-screenshot's `scale` is the pixel ratio of the captured image, so the layout you see is the layout that gets rasterised, just with more pixels.

```ts
// preview: style="aspect-ratio: 1200 / 675; container-type: inline-size"
// heading: font-size in cqi units, e.g. 3.2cqi, instead of px
const node = document.querySelector("#post-preview") as HTMLElement;
const { width } = getImageOptions(platform);
const dataUrl = await domToPng(node, { scale: width / node.offsetWidth });
```

I haven't run this against simpleposty, so treat it as a direction rather than a fix. Rounding can still leave you a pixel off the exact target size, which is worth checking per format.

And make `useFetchImage` refuse anything that isn't an image:

```ts
if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) {
  throw new Error(`Image fetch failed: ${response.status}`);
}
```

### What I never verified

- **Export timing.** I never measured how long either version took to render, so "cheaper" above is about the number of renders, not milliseconds.
- **How it looks today.** `simpleposty.vercel.app` currently returns a `402`, so there's no live app to screenshot.
- **The platform sizes.** As above, they're 2023 numbers.
- **When it broke for simpleposty.** Unsplash's changelog dates the sunset to June 2024. I don't know when the app's photo backgrounds actually stopped working, only that the endpoint returns `503` now.

Version one was slow and honest. Version two was fast and wrote a to-do item.
