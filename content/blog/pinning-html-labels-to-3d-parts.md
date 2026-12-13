---
title: "Keeping HTML labels pinned to 3D parts"
description: How usb-tressa keeps callout arrows attached to the pins of an orbitable 3D USB connector, by projecting named anchor objects to screen space on every render, and the parts of it I'd still fix.
path: /blog/pinning-html-labels-to-3d-parts
published: 2027-01-29T12:00:00.000Z
category: engineering
cover: /blog/pinning-html-labels-to-3d-parts.png
thumbnail: /blog/thumbnails/pinning-html-labels-to-3d-parts.png
---

<img src="/blog/pinning-html-labels-to-3d-parts.png" alt="Pinning labels: named anchor objects on a 3D USB connector, projected to screen space every frame so HTML callouts stay attached">

A label that says "VBUS" with an arrow pointing at the wrong pin is worse than no label at all. That was the problem with the first version of [usb-tressa](https://github.com/aksharahegde/usb-tressa), a small Nuxt and TresJS page that renders USB connectors in 3D, based on Fabien Sanglard's [USB Cheat Sheet](https://fabiensanglard.net/usbcheat/index.html). You can orbit each connector, explode it into parts, and read callouts for the power, data and SuperSpeed pins. Rotate the model and the arrows were supposed to follow the pins. They didn't, quite.

The repo has a planning doc, `ANCHOR_TRACKING_PLAN.md`, that names it in one line:

> Current callouts use static/approximate anchor coordinates. Even with camera projection updates, arrows can drift because anchor sources are not tied to exact geometry points in the component tree.

This post is about how the fix works, and about the things it still doesn't handle. The whole project was three commits on one day in April, so it's a small codebase and I can point at every line.

### Why the labels are HTML

You can put text inside a Three.js scene. I didn't want to. HTML text is sharp at any zoom, wraps on its own, and can sit in a column next to the canvas with normal CSS. The plan lists "full 3D text labels inside scene" as out of scope.

The price is that the HTML layer knows nothing about the scene. A label in a rail on the left of the canvas needs a leader line that ends on a pin, and that pin moves every time the camera does. Something has to tell the overlay, on every frame, where that pin is on screen.

### Why the first version drifted

The quote above is the whole diagnosis. Projecting a point every frame is the right idea, but if the point you project is a guess, you get a guess that moves smoothly. The arrow follows roughly the right region and lands a little off, and the error changes as you orbit because a 3D offset looks different from every angle.

So the fix wasn't better projection. It was making the thing being projected an actual point on the model.

### Anchors are empty groups placed at the pins

Each connector component now declares invisible anchor nodes next to its meshes. They're empty `TresGroup`s, which means plain `Object3D`s in the scene graph, positioned where the pin or part is. From the Type-C component:

```vue
<TresGroup :ref="setAnchorRef('c_vbus')" :position="[-1.25, contactTopY, Z(contactZ, 0.55)]" />
<TresGroup :ref="setAnchorRef('c_cc')" :position="[1.4, contactBotY, Z(contactZ, 0.38)]" />
```

Two details matter here.

The anchor's z position uses the same `Z(base, spread)` helper as the mesh it labels. That helper adds `spread * explodeDistance * explodeProgress`, so when you switch to Exploded mode and the contacts slide forward over 700 ms, the anchors slide with them. The plan suggested making anchors children of the moving group. Using the same formula gets the same result.

The key is a stable technical name, not the label text. Each annotation in `app/data/usb-cheat-connectors.ts` carries an `anchorKey` like `a4_vbus` or `c_sbu`, and the overlay matches on that. Label text can change without breaking anything. One of my favourite keys is `a4_no_ss`, an anchor for the "No SS lanes" callout on the USB 2 Type-A. It points at the insulator, at where SuperSpeed pins would be if there were any.

### A registry that survives remounts

The page needs a map of `anchorKey -> Object3D` per connector. Rather than reaching into the component tree, each connector gets a callback prop:

```ts
function setAnchorRef(key: (typeof anchorKeys)[number]) {
  return (obj: object | null) => {
    props.collectAnchor?.(key, obj)
  }
}
```

Vue calls a function ref with the element when it mounts and with `null` when it goes away. The page's `collectAnchor` adds the object on the first call and deletes the key on the second. Each component also clears its keys in `onBeforeUnmount`.

That cleanup isn't decorative. The connector is rendered with `:key` set to the id, the mode and the active part, so switching from Product to Wireframe, or clicking a callout, remounts the whole connector. Without the `null` path the registry would hold detached objects from the previous instance and the arrows would point at nothing.

### Projecting every frame

`UsbSectionCanvas.vue` listens to the `TresCanvas` `@render` event. On each render it walks the registry and does this:

```ts
anchor.getWorldPosition(work)
work.project(camera)
projected[key] = {
  x: (work.x * 0.5 + 0.5) * 100,
  y: (-work.y * 0.5 + 0.5) * 100,
  visible: work.z > -1 && work.z < 1
}
```

`getWorldPosition` applies every parent transform, including the explode offset and the isometric rotation. `project(camera)` turns that into normalized device coordinates, where x and y run from -1 to 1 across the canvas. The last step maps that to percentages. The y flip is there because NDC y points up and CSS y points down.

<img src="/blog/pinning-html-labels-to-3d-parts-pipeline.svg" alt="Pipeline: an anchor Object3D's world position is projected through the camera to normalized device coordinates from -1 to 1, mapped to 0 to 100 percent with y flipped, and used as the endpoint of an SVG leader line from an HTML label rail">

*From scene graph to overlay. The labels never move. Only the end of each leader line does.*

The canvas emits the result as `anchors-update`, and the page uses each projected point as the end of an SVG polyline. Labels stay in fixed slots in left and right rails, spaced evenly between 14% and 82% of the height. If an anchor hasn't been projected yet, the line falls back to a default endpoint near the middle.

The isometric view comes from rotating the model, not the camera. The group that wraps every connector is rotated by two constants:

```ts
export const ISO_ROT_X = Math.atan(1 / Math.SQRT2)
export const ISO_ROT_Y = Math.PI / 4
```

That's 45 degrees around the vertical axis, then a tilt of about 35.26 degrees, the classic true-isometric angle. With Three's default `XYZ` Euler order, the Y rotation is applied to the model first, which is the order you want. The camera is orthographic and sits on the z axis, so there's no perspective to fight.

### What it doesn't do

Reading the code back, there's a list.

- **`visible` barely means anything.** It only checks that the point is between the near and far planes. With an orthographic camera and a model at the origin, that's true almost all the time. It doesn't check whether the point is off the left or right edge, and the plan explicitly left occlusion out, so an arrow can point at a pin on the far side of the shell. The overlay doesn't read `visible` at all.
- **The overlay re-renders every frame.** Each render builds a new object and assigns it into reactive state, and the template calls `diagramItems()` three times per section. With five anchors per connector it's probably fine. I never measured it.
- **It's desktop only.** Below 900px the overlay and rails are hidden with CSS.
- **No tests.** The plan has a manual checklist: rotate 360 degrees in each mode, toggle modes quickly, change presets. There's no record in the repo that it was run.

There's also one I'd check first if I picked this up again. The overlay SVG uses `viewBox="0 0 100 100"` with `preserveAspectRatio="xMidYMid meet"`, but the canvas isn't square. It's full width and `min(52vh, 36rem)` tall. With `meet`, the browser fits the 100×100 box inside the frame and centers it, so x=100 in the SVG is not the right edge of the canvas. The projected percentages are relative to the canvas, while the HTML label chips are positioned against the full frame. On a wide canvas those coordinate systems disagree.

<img src="/blog/pinning-html-labels-to-3d-parts-aspect.svg" alt="Comparison: with preserveAspectRatio meet, a 100 by 100 viewBox becomes a centered square inside a wide canvas so a point at 80 percent lands inside the square; with none, the viewBox stretches to the canvas and 80 percent lands at 80 percent of the width">

*The same projected point under `meet` and `none`. Only one of them matches the canvas.*

I haven't confirmed how visible that is in a browser. The Vercel deployment is currently paused, so I can't pull up the live page and orbit it. It's a reading of the code, not a bug report. The fix would be small: `preserveAspectRatio="none"` stretches the viewBox to the frame, and the strokes already use `vector-effect: non-scaling-stroke`, so lines wouldn't get fat. The arrowhead markers would stretch, which is the trade.

### What I'd change

Beyond the aspect ratio, I'd use the `visible` flag for something by adding an x and y range check and hiding the line when the anchor leaves the canvas. And I'd stop routing an update per rendered frame through Vue reactivity, either by writing the endpoints straight to the polyline elements or by only emitting when a value actually changes.

None of that changes the core idea, which held up: put a real object where the thing is, and ask the camera where it ended up.
