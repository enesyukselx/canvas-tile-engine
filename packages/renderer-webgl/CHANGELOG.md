# @canvas-tile-engine/renderer-webgl

## 0.9.0

### Minor Changes

- 7a80c76: Export only what was drawn as an image, cropped to it and with a transparent background if you want one.

  - core: `engine.getContentBounds({ layers? })` returns the item-space box around every registered item (or `null`), following removals, `visibleOf` and `clip`. New `ExportImageOptions` and `ContentBoundsOptions` types.
  - renderer-canvas, renderer-webgl: `renderer.exportCanvas(options)` and `renderer.exportBlob(options)` paint the scene into a separate canvas without touching the view. Options: `bounds`, `padding`, `layers`, `pixelRatio`, `backgroundColor`.
  - renderer-server: `renderToBuffer({ fit: "content", padding })` sizes the image to the drawn items, and `cte-render` gains `--fit` and `--padding`.
  - react, react-native: the engine handle forwards `getContentBounds` (`null` before mount).

  ```ts
  const bounds = engine.getContentBounds();
  if (bounds) {
    const blob = await renderer.exportBlob({
      bounds,
      backgroundColor: "transparent",
    });
  }
  ```

- 80e3ba4: Draw pixel art sharp, and draw your own bitmaps.

  - `config.imageSmoothing` (default `true`): set `false` to draw every image with nearest-neighbour sampling, so each source pixel stays a hard-edged square at any zoom. Works in all four renderers, including static images.
  - On the web, an image item's `img` is now typed to also accept an `HTMLCanvasElement`, `OffscreenCanvas` or `ImageBitmap` (new `ImageSource` type), so an app can paint pixels into its own canvas and draw it as one image.

  ```ts
  const engine = new CanvasTileEngine(
    wrapper,
    { scale: 16, size, imageSmoothing: false },
    renderer
  );
  engine.drawImage({ x: 31.5, y: 31.5, size: 64, img: bitmapCanvas }, 1);
  ```

  React Native: images were sampled with nearest neighbour before, whatever their size. They now follow the setting like the other renderers, so an enlarged image is smooth by default. Set `imageSmoothing: false` to keep the previous look.

## 0.8.0

### Minor Changes

- 60f732a: Behavior change: the wrapper element now carries the accessible identity — `tabindex`, `role`, `aria-label`, `aria-describedby` — and every canvas the renderer manages gets `aria-hidden="true"`. Interactive surfaces become keyboard tab stops on upgrade; opt out with `accessibility: { focusable: false }`.

  The wrapper, not a canvas, because `initStyles` gives the wrapper `overflow: hidden` (a focus ring on a canvas would be clipped away), both renderers can adopt an app-authored canvas so "the canvas" is ambiguous, and the WebGL renderer has two of them.

  An attribute you set yourself on the wrapper is **never** overwritten, and teardown removes only what the renderer wrote. A canvas with fallback child content keeps it — that content is your own accessible alternative. A `:focus-visible` outline ships scoped to a `data-cte-a11y-surface` attribute the renderer sets, so a global `outline: none` reset cannot produce an invisible tab stop. It is an attribute rather than a class because React owns `className` on the wrapper it renders and would wipe a class on the next prop change.

  Keyboard events bind to the wrapper (it carries the tab stop) while pointer events stay on the canvas (the coordinate math needs its bounding rect). Only keys pressed while the wrapper itself has focus are handled, so inputs and buttons placed inside the wrapper keep their own keys. Attributes re-apply when `engine.setAccessibility` runs.

- bcea4b7: feat: `clip` — confine a draw registration to a world rectangle

  - Every draw method takes `clip` in its options, and every React/React Native draw component takes it as a prop: a world rectangle the registration is confined to. Nothing it draws paints outside, and nothing outside it hit-tests. That covers a chart's plot area, a minimap frame, or any "this layer belongs inside that box" region — none of which could be expressed before without dropping into `addDrawFunction` and calling `ctx.clip` by hand, which only clips one of the four renderers (on WebGL that context is the text overlay, so the GPU primitives ignored it entirely).
  - **World (item) space**, the same coordinates `fitBounds` and `itemsBounds` use (cells `0..N-1` span `-0.5..N-0.5`), so a clip pans and zooms with the scene. It is not the raw pointer space `hitTest` and `hitTestRect` take, which is half a cell off. For a chart plot area that is the behavior you want: the axes drawn outside the clip keep their position relative to the data, and panning cannot smear the series across them.
  - Applies to every draw kind, `drawGridLines`, the `drawStatic*` variants and `addDrawFunction` included.
  - **Hit testing follows the clip**, or clipped-away items would stay clickable. Point queries reject before any geometry work; marquee queries are narrowed to the overlap rather than skipped when they miss, so a selection half inside the clip cannot reach what is cut away. `padding`/`paddingPx` deliberately do not widen a clip: they grow an item's own tap target, and a target that is not drawn has nothing to grow.
  - Axis-aligned rectangles only. An arbitrary shape would need the stencil buffer on WebGL, where path fills already live, so the scope stops at what all four renderers can do identically.
  - The React `clip` prop is compared **by value**, unlike `items`, so an inline object literal does not re-register the draw call on every render.

  Purely additive: a registration without a `clip` behaves exactly as before.

  Internally each renderer supplies a clip adapter to the shared layer manager, which applies it inside the `save()`/`restore()` pair every draw callback already runs in. The layer manager stays free of coordinate math because the renderers genuinely need different spaces — CSS pixels for a Canvas2D or Skia path clip, device pixels measured from the bottom for a WebGL scissor. WebGL cuts on both of its surfaces: the scissor for batched primitives, an ordinary path clip for the 2D overlay that carries text and custom drawing.

- 164e37d: feat: gradient fills — `fillStyle` takes a `Paint`, not just a color string

  - `fillStyle` on shapes (`Rect`, `Circle`) and on `PathStyle` now accepts a linear gradient as well as a CSS color string. This is what an area chart, a fading bar, or a shaded zone needed, and what previously had to be faked by drawing the ramp out of many shapes.
  - `strokeStyle` and text fills stay color strings, deliberately. A stroke has no box to normalize a gradient axis against, and "along the stroke" and "across the stroke" are equally fair readings of the same axis, so the ambiguity stays out of the API rather than being answered differently by each renderer.
  - **Box units are the default and make a gradient object reusable.** `{ from: { x: 0, y: 0 }, to: { x: 0, y: 1 } }` means "top to bottom" for every item that uses it, whatever its size, position, or rotation — a rotated shape's ramp turns with the shape. `units: "world"` places the axis in world coordinates instead, so neighbouring items each show their own slice of one scene-spanning ramp and it moves with the camera.
  - Stops are normalized before painting: offsets clamped to `0..1` and sorted ascending, with stops sharing an offset keeping their authored order so a hard color break stays hard. An empty list paints nothing; a single stop paints flat. Both properties are load-bearing rather than defensive — Canvas2D's `addColorStop` throws on an out-of-range offset and Skia's `MakeLinearGradient` expects ascending positions.
  - Identical output on all four renderers, arbitrary stop counts and any axis angle included, so swapping `RendererCanvas` for `RendererWebGL` stays the one-line change it is documented to be. WebGL gets there with a ramp texture plus a per-vertex gradient parameter: the parameter is affine in position, so interpolating it is exact however many stops the ramp has, and the stop count never touches the vertex count.
  - `drawStatic*` accepts gradients too, with the caveat their cache already carries: it is recorded at one scale, so a `"world"` axis is baked at the scale the cache was built with.
  - Core exports the shared resolution helpers the renderers agree through: `isGradient`, `normalizeStops`, `gradientAxisPx`, `gradientT`, and `paintKey`. Keys are structural, so a gradient spec rebuilt inline inside a `styleOf` callback still hits each renderer's cache.

  Purely additive: every existing `fillStyle` string renders exactly as before.

- c399475: Add a `crossOrigin` option to `RendererCanvas` and `RendererWebGL`. The DOM image loader hardcoded `crossOrigin="anonymous"`, which turns every image request into a CORS request: tiles and sprites served from a bucket, a CDN, or a third-party tile server without an `Access-Control-Allow-Origin` header failed to load entirely, where without the attribute they would have loaded fine and merely tainted the canvas. The failure also surfaced as `Image failed to load: <src>`, pointing at the URL rather than at the missing header.

  The default is unchanged (`"anonymous"`); pass `new RendererCanvas({ crossOrigin: null })` to drop the attribute, or `"use-credentials"` for CORS requests with cookies. Failure messages now name CORS as a possible cause while the attribute is set.

  WebGL genuinely needs CORS-clean images — a tainted image cannot be uploaded as a texture — so `crossOrigin: null` is only safe there when every image is same-origin. Relatedly, `RendererWebGL` no longer throws when it meets a tainted image: the upload is attempted once, logged with the CORS cause, and that image is skipped so the rest of the frame still draws.

- 55af19c: Add keyed `ItemCollection` sources for dynamic rect, circle, image, text, line, and path drawings. Insert, update, remove, and batch items without replacing the draw registration, with incremental spatial-cache updates and synchronous hit testing. Collection hit results include a stable key.

  Add coalesced `requestRender()` scheduling with automatic repaint after collection changes and lifecycle-safe subscription cleanup. React and React Native components and handles accept collections and share the engine's repaint scheduler. Existing single-item, array, static, and sprite inputs remain compatible; custom renderers opt into collection updates through `IDrawAPI.applyDrawChanges`.

- e0c6ed3: feat: pixel sizing for `Rect` and `fontWeight` for text

  Two gaps in the same corner of the item API, both about a value that should not scale with zoom.

  - **`Rect.sizePx` / `widthPx` / `heightPx`.** Rect was the only anchored primitive without a pixel size — `Circle` has `sizePx`, `ImageItem` has `sizePx`, `Text` has `fontPx` — so a marker that must stay a fixed size on screen could not be a rectangle. Because Rect already carries `width`/`height`, the per-axis fields come along too: a shared-only `sizePx` would just move the asymmetry. Resolution order per axis is pixels before world units and specific before shared: `widthPx` → `sizePx` → `width` → `size`. Hit testing follows the drawn box on both axes, and culling re-evaluates it per frame because a pixel-sized box grows in world units as the camera zooms out.
  - **`Text.style.fontWeight`.** Accepts `"normal"`, `"bold"`, and the numeric `100`–`900`. Canvas2D's font shorthand also takes the relative `bolder`/`lighter`, but Skia has no equivalent, so they are excluded rather than silently ignored on native. An unset weight is omitted from the font shorthand entirely rather than emitted as `"normal"` — the CSS shorthand resets every property it does not list, so an unconditional weight would change what existing callers get.

  Both are additive; existing items render exactly as before.

  The `drawStatic*` variants ignore the pixel sizes, matching how `drawStaticCircle` already ignores a circle's `sizePx`: a cache is recorded at one scale and blitted afterwards, so a screen size cannot hold across zooms. On WebGL, where statics are aliases of the dynamic path, `drawStaticRect` strips the fields itself so the four renderers stay identical and the hit box (registered with `ignoreSizePx`) keeps matching what is drawn.

  New core helpers `resolveBoxPx`, `resolveBoxWorld` and `maxPxExtent` are exported alongside the existing `resolveSizePx`/`resolveSizeWorld` pair.

- 91b4014: Behavior change: both renderers now watch `prefers-reduced-motion` and feed it to the engine, so on upgrade users with the OS setting enabled get instant camera movement instead of animation. The opt-out is `accessibility: { reducedMotion: false }` in the engine config.

  The watcher starts unconditionally in `setupEvents()` — reduced motion is an accessibility preference, not one of the opt-in `eventHandlers` — and stops in `destroy()`. It only ever writes the platform slot, so an explicit app preference always wins.

- e7509c1: feat: `responsive: "fill"` — the mode that hands both axes to the container

  - New responsive mode alongside `"preserve-scale"` and `"preserve-viewport"`. The wrapper gets `width: 100%` and `height: 100%`, the scale stays fixed, and the visible world area follows the container on both axes. This is the mode a canvas embedded in a panel, grid cell, or split pane needs: the existing modes each pin the height (`"preserve-scale"` to `config.size.height`, `"preserve-viewport"` to the configured width/height ratio), so neither could fill a box whose height is decided by the layout.
  - `config.size` only seeds the first frame in this mode. `engine.resize()` and `eventHandlers.resize` stay ignored while any responsive mode is active, unchanged.
  - Scale limits follow the `"preserve-scale"` rule, now with the height participating: with finite `bounds`, a shorter container lowers the minimum limit through the vertical fit as well as the horizontal one, so "minScale shows the whole board" survives a resize in either direction.
  - The container must have a definite height, because the wrapper cannot supply one — the canvas inside it is absolutely positioned, so its content height is zero (a flex or grid child also needs `min-height: 0`). A collapsed container would otherwise render a silently blank canvas, so a zero-height first measurement warns once.
  - Purely additive: existing configs are untouched, and the renderers pick the mode up through the shared DOM sizing watcher with no per-renderer branching.

### Patch Changes

- a4d056a: Bound the number of grid lines drawn when zoomed out. When lines would be less than 2px apart on screen, every renderer now draws only every 2nd, 4th, 8th, ... line, keeping the count proportional to the viewport size instead of growing with 1 / scale (previously 10,000 lines per axis per frame at scale 0.1 with `cellSize` 1 on a 1000px canvas). The remaining lines stay on multiples of `cellSize`, so they do not shift while panning, and grids at least 2px apart draw exactly as before.
- 1b68c1d: Fix: the renderers' color caches no longer grow without bound, so `styleOf` can compute a color string per frame the way it is documented to.

  Both renderers memoize parsed colors keyed on the raw CSS string, and both only dropped that map on destroy. That is right for a fixed palette, but the natural way to write a pulse, a heat map, or a fade is a computed string — a `styleOf` returning `fillStyle: "hsl(" + item.data.load * 120 + ", 70%, 50%)"` — and every distinct value it ever produced stayed resident for the renderer's lifetime. A 60fps animation over a large item set added tens of thousands of entries per minute.

  - Both caches are now a fixed-capacity LRU. The bound is sized per renderer — 4096 entries in `renderer-webgl`, 8192 in `renderer-skia`, where a miss is a native call rather than an inline parse — so it clears the working set even when `styleOf` gives every cell on screen its own color. A palette that is touched every frame stays resident; computed one-off colors cost a fixed amount of memory instead of one permanent entry each.
  - `renderer-webgl` additionally parses the `#rgb`/`#rgba`/`#rrggbb`/`#rrggbbaa`, `rgb()`/`rgba()`, and `hsl()`/`hsla()` forms inline, in both the legacy comma and the modern space/slash syntaxes. Those were previously normalized by painting onto a 1x1 canvas and reading the pixel back — a GPU-to-CPU sync per new color, per frame, which the bound alone would have made more frequent. Everything else (named colors, `color-mix()`, `oklch()`, ...) still goes through the canvas, unchanged.

  Colors render the same. The inline path keeps full float precision where the pixel readback quantized to 8 bits per channel, so an `hsl()` or fractional-alpha value can differ from the old result by less than 1/255.

- b7c1115: Keep partially visible dynamic shapes and labels on screen by culling against conservative painted bounds, including origins, rotation, stroke width, and measured text. Use the same bounds above and below the spatial-index threshold, update pixel-sized bounds when zoom changes, and respect live style decorations.
- 9d10090: Declare `@canvas-tile-engine/core` only as a peer dependency (`>=0.12.0`) instead of also listing it under `dependencies`. The renderers and bindings now always use the app's own copy of core, so a core release outside the old caret range can no longer install a second copy that the renderer is wired to instead of the app's engine. Apps must install `@canvas-tile-engine/core` themselves, which the installation docs already require. The minimum is 0.12.0 because these releases import core APIs added in that version.
- f24978d: Default each text item's color to black after resolving `styleOf`, matching Skia. Text without `fillStyle` no longer inherits the frame background or a previous label's color. Explicit item colors and paint-time overrides are preserved.
- dc94208: Keep browser mouse drags active outside the canvas until release, without duplicate movement or release callbacks on re-entry. Cancel interrupted mouse and touch gestures on lost buttons, window blur, renderer teardown, and touchcancel without generating clicks or leaving stale drag/pinch state. Preserve immediate onMouseLeave notifications, release active presses once, and isolate touch gestures to contacts that started on the canvas.
- 2254087: Give each `exports` condition a type declaration of its own module format: `import` now resolves to `dist/index.d.mts` (ESM) and `require` to `dist/index.d.ts` (CommonJS). Before, TypeScript read the CommonJS declaration for ESM imports too (flagged as "Masquerading as CJS" by arethetypeswrong and by publint), so with `moduleResolution` set to `NodeNext` or `bundler` it accepted a default import such as `import engine from "@canvas-tile-engine/core"`. No package has a default export, so that import then failed in Node or in the bundler. TypeScript now reports it at compile time; use named imports. The JavaScript entry points, the top-level `types` field and the declarations' contents are unchanged.
- e448607: A gradient fill whose axis has zero length (`from` and `to` on the same point) now paints nothing on every renderer, whatever its stops. That is the Canvas2D rule and what a browser already did. Before, the server and React Native Skia painted the last stop flat and WebGL painted the first stop flat. Core's `gradientT` and `LinearGradient` documentation now states this instead of claiming the first stop is painted.
- 768c80a: Return live camera scale limits from `getConfig()` after responsive sizing while retaining authored scale and size internally, preventing repeated-resize drift. Preserve-viewport resizing now honors runtime `setScaleLimits()` replacements and keeps the adapted range ordered when a replacement minimum exceeds the original base scale.
- 9843392: Handle negative and `NaN` sizes the same way on every renderer. Sizes must be zero or positive: a negative or `NaN` `size`, `width`, `height`, `sizePx`, `widthPx` or `heightPx` now empties the whole item, so it paints nothing (no fill, no border) and never hits. Before, each renderer did something different. Browser Canvas2D threw `IndexSizeError` for a negative circle size on every frame, and `drawStaticCircle` threw at registration. On the server, `drawStaticCircle` with a `NaN` size aborted the Node process with a native `@napi-rs/canvas` panic. WebGL drew a broken outline for a negative rect. Images were mirrored on the server and WebGL and missing on React Native. Hit tests matched some negative items and missed others. To grow a bar the other way, keep its extent positive and move its `origin`.

  Related fixes:

  - An item whose size resolves to 0 now never hits, even with `padding`. A rect with one zero side and a positive other side is unchanged: it still strokes as a line.
  - WebGL no longer leaves a faint dot for a circle of size 0.
  - A `NaN` size in a hit-test registration of more than 500 items no longer hides the other items from `hitTest`.

- 9843392: Handle non-finite positions the same way on every renderer. Positions must be finite: an item whose `x` or `y` is `NaN` or infinite now paints nothing and never hits, and the rest of its draw call is unaffected. The same applies to a line with such an endpoint and to a `points` path with such a vertex, which is skipped as a whole. Before:

  - On the server, `drawStaticCircle` with an item at `NaN` aborted the Node process with a native `@napi-rs/canvas` panic.
  - One such item broke its whole static draw. On React Native Skia the `drawStatic*` layer painted nothing at all. On Canvas2D and the server the cache bitmap became `NaN`-sized, or the cache was disabled for an infinite position.
  - A `points` path with a bad vertex drew differently per renderer: Canvas2D dropped just that vertex, Skia the whole path, WebGL the segments around it. An infinite line endpoint was not culled.
  - One `NaN` position in a hit-test registration of more than 500 items hid every other item from `hitTest`, and `hitTestRect` could match items at `NaN`.

- 6015336: Describe each package accurately on npm. `core` and `renderer-canvas` had the same description and keywords, and the WebGL and Skia renderers reused that template, so npm search could not tell the engine from its renderers. `core` is now described as the renderer-agnostic engine, and each renderer as a renderer that is used together with `@canvas-tile-engine/core`, each with its own keywords.
- 700f731: Preserve per-item fill and stroke order for rectangles, circles, and paths. Batch only consecutive compatible paints so later fills correctly cover or blend over earlier outlines.
- 5b4aebb: fix: handle a path `arc` with a negative `radius`, and any non-finite path command value, the same way on every renderer. A `drawPath` item whose `commands` hold a negative arc radius or a `NaN`/infinite number now paints nothing and never hits. That includes items added later through an `ItemCollection` and commands edited in place. A zero radius stays valid.

  Before, each renderer did something different with the same item:

  - In the browser, Canvas2D threw `IndexSizeError` from `arc()` on every frame. The rest of the frame never painted (later layers, `onDraw`, overlays), and the canvas state stack leaked.
  - On the server, an arc with a `NaN` or infinite center aborted the whole Node process with a native `@napi-rs/canvas` panic. A negative radius dropped only the arc.
  - WebGL filled a coarse copy of the arc mirrored through its center.
  - Skia dropped the arc for a negative radius and the whole path for a non-finite value.
  - Hit tests matched the mirrored shape.

  `pathCommandsBounds` and `pathItemBounds` return `null` for such a list, so `itemsBounds` skips it, and `flattenPathCommands` returns no subpaths. `traceCommands` traces nothing for it, and never hands `arc()` a negative radius or a non-finite value. A rounded `points` path with a `NaN` vertex no longer aborts the server either: the corners next to it join straight.

- bf19844: Fix: a responsive map (`preserve-viewport` or `preserve-scale`) mounted while its wrapper measures 0x0 — a hidden tab, a collapsed accordion, a not-yet-opened modal, a flex parent on first paint — no longer permanently corrupts the camera with `NaN`.

  `ResponsiveWatcher.start()` now skips its initial sizing pass when the wrapper's measured size is degenerate, instead of deriving a scale of 0 and having `Camera.setCenter` divide by it. The zero check is mode-aware: `preserve-viewport` derives the wrapper's height from its width and is itself what assigns that height, so a zero height on first measurement is normal there and only a zero width is treated as hidden; `preserve-scale` requires both dimensions. The `ResizeObserver` it already installs picks up the initial sizing once the wrapper transitions to a real size, using the same mode-aware check. `applySize` also gained a matching defensive guard.

- 3ca8eee: Internal refactor: the world-space geometry every renderer's draw pipeline duplicated now comes from one place.

  - Per-item path culling bounds (control-point hull for command paths, vertex box for polylines) was a byte-identical block in all three draw pipelines. They now call core's `pathItemBounds`.
  - `getViewportBounds` / `isVisible` were identical private methods in each pipeline; they move to a new `geometry` entry point in the private `@canvas-tile-engine/renderer-shared` package, so the viewport-plus-tile-buffer formula is stated once instead of six times. Renderer-only helpers stay out of core's public API.
  - `renderer-skia` now consumes `renderer-shared` like the other three renderers (bundled source, nothing new on npm).

  No behavior change.

- 868229a: Internal refactor: the FPS loop, the debug HUD and the coordinate overlay are computed in one place instead of two.

  - The rAF sampler behind `FPS: n`, the block that assembles the HUD strings from camera/viewport state, and the overlay's border geometry, font-size clamp and label loop were duplicated line for line between `renderer-shared` and `renderer-skia`. They move to a new `scene` entry point in the private `@canvas-tile-engine/renderer-shared` package; each renderer keeps only its paint calls (`fillRect`/`fillText` vs `drawRect`/`drawText`).
  - Skia's HUD offset — the panel sits 50px lower so the status bar / notch does not hide it — is now the shared layout's `topOffset` argument rather than an undocumented divergence.
  - `renderer-skia`'s `Layer` was a byte-for-byte reimplementation of the shared one; it now uses the shared manager, which restores Skia canvases to their save depth exactly as before. `DrawHandle` is re-exported from core (same shape) instead of from the deleted module.
  - The sampler's stop path is fixed on the way: stopping now cancels the frame the last tick queued and starting clears the sample window. Stopping and restarting within the same frame previously left two chained loops running, which roughly doubled the reported `FPS: n` for the rest of the session; the HUD never reached that path, so no released renderer showed it.

  No other behavior change.

- 5b8e9fe: Thin out coordinate overlay labels when zoomed out instead of drawing one per cell. Once neighboring labels would crowd each other, each axis labels only every 2nd, 5th, 10th, 20th, ... coordinate, so the labels stay legible and the per-frame text count is bounded by the viewport size rather than growing with the visible world span (previously about 14,000 labels per frame at scale 0.1 on an 800x600 canvas). Labels stay on their coordinates while panning, and views where every label already fits are unchanged.
- 94ab3ac: Reject invalid grid intervals synchronously with a `RangeError` in the engine and every renderer's draw API. `cellSize` must be a positive finite number, preventing negative intervals from hanging grid rendering. A rejected same-id registration leaves the previous draw intact; positive fractional intervals remain supported.
- 991565f: fix: a clip with an axis given max-first no longer blanks WebGL's GPU-drawn primitives. The scissor used to collapse to nothing for such a clip while the text overlay was still clipped to the sorted rectangle; both now cut on the sorted rectangle, as Canvas2D does. The engine already sorts every clip before it reaches a renderer (see `@canvas-tile-engine/core`), so this matters for code that calls the renderer's draw API directly.
- f11ee80: Fix wrong and flickering gradient fills in `RendererWebGL` when a frame paints more than 256 distinct gradients. The gradient ramp atlas restarted at 256 rows in the middle of a frame, so fill-only rects and circles still queued for drawing were painted with another item's ramp, and a different set of items was wrong on every frame. Rows are now only dropped between frames; within a frame the atlas grows (up to 1024 rows, or the GPU's texture size limit if smaller), and past that it draws the queued shapes before it restarts. Gradients that differ only in direction or units now share one ramp row, and an unchanged scene no longer re-uploads its ramps every frame.

  Also, `dispose()` now deletes the gradient ramp texture, which it used to leave allocated on the GPU.

- 8af5431: Render WebGL rectangle borders along their rounded contour, including continuous dashes and rotation. Normalize corner radii against each adjacent horizontal or vertical edge, and preserve valid asymmetric radii larger than half the short edge in every fill shader. Match Canvas2D validation for invalid radii, avoid overflow with large finite radii, and blend translucent rounded strokes only once per pixel even when the width exceeds a corner radius. Handle collapsed rectangles without duplicate solid strokes and keep dash phase on their returning edge.
- e448607: Very short gradient axes now paint the same on WebGL as on the other renderers:

  - An axis of 1/32768 px or less, but not zero, paints the gradient's last stop flat, as Canvas2D in a browser, the server and React Native Skia do. WebGL drew a hard step there instead. A longer short axis is still a hard step at the axis position, first stop before it and last stop after, as on every renderer.
  - On GPUs whose `mediump` floats are half precision (common on mobile), the gradient parameter handed to the GPU is kept within that range. A very short axis, or a very large shape, used to push it past what such a GPU can store, which can paint the wrong color or none at all. The ramp stays centered where it was and widens by at most a pixel per 16384px of distance from the axis. GPUs with full-precision `mediump` floats, typical on desktop, paint exactly as before.

- edb53fe: Release GPU textures when their image sources are garbage-collected. The texture cache held every image or canvas ever drawn, so apps that swap spritesheets, stream tiles, or load and drop assets grew GPU memory without bound and kept those sources from being collected even after `ImageLoader.clear()`. Sources are now held weakly and a collected source's texture is deleted; `invalidateTexture` and `destroy()` still free textures immediately.

## 0.7.0

### Minor Changes

- 2670beb: feat: per-item Line style

  - `Line` items accept an optional `style?: LineStyle`, overriding the call-level `drawLine` style per item — mixed-style batches no longer need one `drawLine` call per style, and the last primitive without item-level styling joins the Rect/Circle/Path/Text convention. The call-level style stays as the batch default; `styleOf` decorations still overlay both at paint time.
  - Because item styles are registration-time (unlike paint-time `styleOf` decorations), they may change `lineWidth`/`lineWidthPx`: hit testing resolves the item's own stroke width, so a thick line gets a matching hit area — the first way to give individual lines their own width. Renderers resolve the painted width from these same registration-time layers only, so a width smuggled past the decoration types at runtime (JS callers, non-literal returns) can never desync the painted stroke from the hit corridor.
  - Styles overlay unit pair by unit pair via the new shared `overlayLineStyle` helper (exported from core): a layer that sets either field of a pair (`lineWidth`/`lineWidthPx`, `lineDash`/`lineDashPx`) replaces the whole pair, so an item's world-unit value is never shadowed by the batch's `*Px` value. This also fixes a latent `styleOf` merge bug where a dash decoration could be shadowed by a call-level `lineDashPx`.
  - Renderer batching is preserved: runs of lines on the shared batch style still collapse into a single stroke (Canvas2D/server); items with their own style stroke solo, exactly like decorated items already did. WebGL maps overrides onto its per-instance color/width/dash; Skia mutates and restores the shared stroke paint.

- c5c51a2: feat: dashed borders for Rect and Circle

  - `DrawObject.style` (used by `drawRect`, `drawCircle`, and their static variants) accepts `lineDash` and `lineDashPx`, completing the stroke unit convention the shapes already follow for `lineWidth`/`lineWidthPx`: `lineDash` is world units and scales with zoom, `lineDashPx` is screen pixels and wins when both are set. Semantics match Canvas2D `setLineDash` (odd-length patterns repeat; empty, negative, or zero-sum patterns fall back to solid) — the same contract `Line` and `Path` styles already use.
  - All four renderers apply the pattern to shape borders: Canvas2D and server via `setLineDash` around the stroke, Skia via a dash path effect on the stroke paint, WebGL by tessellating the border into dash sub-segments on the CPU — the dash phase flows continuously around rect corners and circle outlines.
  - Because the fields live on `DrawObject.style`, they are also available in `styleOf` decorations: a dashed selection or hover outline is a paint-time state change, no re-registration.
  - Static draw variants support dashed borders too. World-unit `lineDash` holds everywhere; `lineDashPx` follows the same static-path rules as `lineWidthPx` (Canvas2D/server caches rebuild per scale so it stays pixel-accurate; Skia pictures bake it at the record scale — use dynamic draws when a zoom-independent px pattern must hold).

- c561670: Add `visibleOf` and `interactiveOf` per-item callbacks alongside `styleOf`.

  - `visibleOf(item)`: return `false` to skip an item for the frame — it is neither painted nor hit-testable. Like `styleOf`, it reads external state live: mutate a filter set and call `render()` without re-registering or rebuilding the spatial index. Available on `drawRect`, `drawCircle`, `drawText`, `drawLine`, `drawPath`, and `drawImage` (dynamic draws only, like `styleOf`).
  - `interactiveOf(item)`: return `false` to keep an item out of `hitTest`/`hitTestFirst`/`hitTestRect` while it stays painted — the per-item counterpart of `hitTest: false`. Queries fall through to items below it. Items hidden by `visibleOf` never hit-test, regardless of this callback. Available on the hit-tested kinds (`drawRect`, `drawCircle`, `drawImage`, `drawLine`, `drawPath`).

  `drawImage` gains an options object (`ImageDrawOptions`) carrying `id`, `hitTest`, and the two new callbacks; it still has no `styleOf` — images carry no `style`, appearance changes go through item fields like `opacity` (read live at paint time).

  The React and React Native `Rect`, `Circle`, `Image`, `Line`, `Text`, and `Path` components accept matching `visibleOf`/`interactiveOf` props (`Text`: `visibleOf` only), read through refs like `styleOf` so identity changes never re-register.

### Patch Changes

- b9b2e0e: refactor: dedupe origin-offset math into `resolveOrigin`/`computeOriginOffset`, newly exported from `@canvas-tile-engine/core` and shared by all renderers and hit testing. No behavior change.
- 22167f8: fix: path decorations can no longer change painted stroke width or corner radius

  `PathDecorationStyle` excludes `lineWidth*`/`cornerRadius*` because hit-test geometry resolves at registration time — but that guard is type-level only, and TypeScript's excess-property check does not fire on non-literal returns (or in plain JS). A width or corner radius smuggled into a `styleOf` decoration was applied when painting while hit testing kept the registration-time values: a silent visual/interaction desync. Renderers now resolve geometry-feeding values (stroke width, corner radius) from the registration-time `item.style` only — the same layer hit testing reads — so the desync is structurally impossible. Decoration color, dash, and fill behavior are unchanged.

- aa04dec: Internal refactor: the Canvas2D drawing pipeline (CanvasDraw, Layer, CoordinateOverlayRenderer, DebugOverlay, applyLineWidth) moved to the private `@canvas-tile-engine/renderer-shared` package and is bundled into each renderer, removing the duplicated copies. renderer-canvas and renderer-server now run byte-identical drawing code, and renderer-webgl's 2D overlay (coordinate overlay, debug HUD, layer management) uses the same shared modules. No behavior change.
- 6ae94fd: Internal refactor: DOM plumbing modules (EventBinder, ImageLoader, SizeController, ResizeWatcher, ResponsiveWatcher, initStyles) moved to the private `@canvas-tile-engine/renderer-shared` package and bundled into each renderer, removing duplicated copies. No behavior change.
- Updated dependencies [d35db27]
- Updated dependencies [3696d8c]
- Updated dependencies [77d471c]
- Updated dependencies [2670beb]
- Updated dependencies [b9b2e0e]
- Updated dependencies [c5c51a2]
- Updated dependencies [c561670]
  - @canvas-tile-engine/core@0.11.0

## 0.6.0

### Minor Changes

- dae6f9b: feat: styleOf — paint-time decoration without re-registration

  - The dynamic engine draw methods (`drawRect`, `drawCircle`, `drawText`, `drawLine`, `drawPath`) accept an optional `styleOf` callback in their `options`. It runs per item on every frame at paint time; the returned fields overlay the item's own `style` for that frame (`undefined` leaves the item untouched). Because it resolves at paint time it reads external state live: mutate a selection/hover set and call `render()` — items are never re-registered and the spatial index never rebuilds, turning selection updates from O(n) alloc + index rebuild into an O(1) state change plus repaint.
  - Decoration types are narrowed where style feeds hit-test geometry: `Line` and `PathItem` decorations exclude `lineWidth`/`lineWidthPx` (and `cornerRadius`/`cornerRadiusPx` for paths), which are resolved at registration time. Rect/circle/text decorations allow the full style. For `drawLine`, `styleOf` overlays the call-level `style` per item — also the first way to give individual lines their own color. Paint order is preserved on every renderer: array order stays z-order (Canvas2D renderers batch undecorated runs contiguously and stroke decorated lines in place), matching hit-test's "later item wins" priority.
  - React and React Native: the `Rect`, `Circle`, `Text`, `Line`, and `Path` components accept a `styleOf` prop. It is read through a ref, so its identity may change on every render at no cost (inline arrows are fine); a change only repaints. `useMemo` discipline now applies to `items` (geometry) only. The imperative `EngineHandle` draw methods also accept the new `options` parameter (including `id`).
  - Static draw methods intentionally do not support `styleOf`: caches replay a recorded picture, so per-frame decoration cannot apply. Changing styles is dynamic content — use the dynamic methods with `styleOf`, or an overlay registration.

### Patch Changes

- Updated dependencies [e79724c]
- Updated dependencies [dae6f9b]
  - @canvas-tile-engine/core@0.10.0

## 0.5.0

### Minor Changes

- e9b8aa0: Path v2 phase 2: free-form `commands` — curves, arcs, subpaths, holes

  `PathItem` gains a Canvas2D-style `commands` list (`moveTo` / `lineTo` / `arc` / `quadraticCurveTo` / `bezierCurveTo` / `closePath`; world units, angles in degrees) as the free-form alternative to the `points` polyline. Each `moveTo` starts a new subpath, so one item can be an outline plus holes: under `evenodd` any overlapping subpath punches a hole, under `nonzero` a hole winds opposite its outer ring — Canvas2D `fill()` semantics on every renderer (Canvas2D/server/Skia replay natively; WebGL flattens through a shared core implementation with a 2× scale-bucket cache and fills via multi-ring stencil winding).

  Hit testing follows the same geometry: filled command paths hit on their interior with holes excluded, curves hit on the actual flattened curve, strokes on every subpath. `closed` and `cornerRadius` remain `points`-form sugar — with `commands`, use `closePath` and explicit arcs.

- 4a5eecd: Path v2: free-form `PathItem` paths with fill and hit testing

  `drawPath` (and the React/React Native `Path` component) now accepts `PathItem` objects: `{ points, closed, fillRule, style, data }`. Paths can be closed, filled under a `nonzero`/`evenodd` fill rule, styled per item (stroke, dash, and new `cornerRadius`/`cornerRadiusPx` tangent-arc corner rounding on the shared world-vs-px unit convention), and carry app `data`. The legacy bare-`Coords[]` form with a call-level style keeps working but is deprecated.

  Paths and lines join hit testing: filled paths hit on their interior, unfilled paths and lines hit within half the stroke width of the geometry (resolved against the live camera scale, with a minimum tap width so hairlines stay tappable). `Line` items accept an optional `data` field, and `engine.drawLine` accepts the full `LineStyle` (dash included).

  All four renderers implement the new form with identical corner-arc geometry via the shared `traceRoundedPath`/`cornerArc` helpers, and path fills are exact everywhere: WebGL fills through a two-pass stencil-then-cover pass, so both fill rules match Canvas2D on self-intersecting outlines and translucent fills show no self-overlap seams.

- e32b9ee: `sizePx` on Circle/Image and `flipX`/`flipY` on ImageItem

  `sizePx` is the marker-pattern analog of Text's `fontPx`: a fixed screen-pixel size (circle diameter / image box), independent of zoom, taking precedence over the world-unit `size`. Hit testing resolves it against the live camera scale, and culling accounts for pixel items' world extent growing as the camera zooms out. `drawStaticCircle`/`drawStaticImage` ignore `sizePx` on every renderer — static caches replay at a recorded scale, so pixel sizing cannot hold there.

  `flipX`/`flipY` mirror an image around its draw box center — a true mirror, which no rotation can produce (one right-facing sprite serves both directions). They combine with `rotate` (mirror first, rotation second) and spritesheet `sprite` frames, work in static image draws, and don't affect hit geometry.

- be54576: Add an `onWheel` callback for wheel (desktop) and pinch (touch) zoom gestures. Unlike `onZoom`, which reports the resulting scale, `onWheel` reports the input gesture itself: the standard `coords`/`mouse`/`client` payload (the pinch midpoint on touch) plus `{ deltaY, direction, source }`, and it fires even when the scale is clamped at a limit. `deltaY` is negative when zooming in; for pinch it is synthesized as the wheel delta that would produce the same zoom factor, so both sources read on one axis. Requires `eventHandlers.zoom`; no new config flag. Exposed as an engine property, on all interactive renderers, and as an `onWheel` prop in the React and React Native components.

### Patch Changes

- Updated dependencies [3f963dc]
- Updated dependencies [90db398]
- Updated dependencies [5ff7617]
- Updated dependencies [e9b8aa0]
- Updated dependencies [4a5eecd]
- Updated dependencies [92afd33]
- Updated dependencies [97cdb9e]
- Updated dependencies [4222d1e]
- Updated dependencies [e32b9ee]
- Updated dependencies [be54576]
  - @canvas-tile-engine/core@0.9.0

## 0.4.0

### Minor Changes

- c4c5c01: Custom draw callbacks receive ready-made coordinate transform helpers, so user code never re-derives the `(world - topLeft) * scale` formula or the cell-center offset. `addDrawFunction` callbacks (and the React/RN `DrawFunction` children) get a fourth `transform` argument with `worldToScreen(x, y)` (item-space in, integers are cell centers) and `screenToWorld(x, y)` (raw corner-space out, like event `coords.raw`); existing three-argument callbacks keep working.

  **BREAKING:** `onDraw` now uses the same signature as `addDrawFunction`: `(ctx, coords, config, transform)` instead of `(ctx, info)`. Migration: `info.scale` → `config.scale`, `info.width`/`info.height` → `config.size.width`/`config.size.height`, `info.coords` → the `coords` argument.

- b8e76ca: **BREAKING:** `style.lineWidth` and `radius` are now world units and scale with zoom, matching item geometry and Text's `size`/`fontPx` precedent (previously they were fixed screen pixels). Migration: keep old visuals with the new `lineWidthPx`; divide old radius values by your typical scale (e.g. `radius: 8` at scale 40 becomes `radius: 0.2`). GridLines keep their zoom-independent pixel width. This also makes Skia static-picture replay consistent with dynamic drawing instead of a documented quirk.

  **New:** dashed Line/Path rendering via `LineStyle.lineDash` (world units, dashes anchored to the world) and `lineDashPx` (screen pixels). Follows Canvas2D `setLineDash` semantics; the pattern flows continuously around Path corners on every renderer (WebGL tessellates dashes on the CPU). Shared unit resolvers (`resolveLineWidthPx`, `resolveLineDashPx`, `resolveRadiusPx`) are exported from core.

### Patch Changes

- 7e78df9: Make disabled interactions actually leave platform defaults alone. DOM renderers no longer call `preventDefault` unconditionally: with `zoom` off the mouse wheel scrolls the page again, with `rightClick` off the browser context menu opens, and with `click`/`drag`/`zoom`/`hover` all off touch gestures scroll the page instead of being captured (taps still reach mouse callbacks via the browser's synthetic mouse events). The React Native wrapper now claims the gesture responder only while an interaction is enabled or an `onMouseDown`/`onMouseUp` callback is set, so parent scroll views keep receiving touches. Checks run per event, so `setEventHandlers()` toggles keep working.
- 2f161cb: `onMouseDown`/`onMouseUp` and drag now react to the primary (left) mouse button only. Previously every button fired them: right-button and middle-button drags panned the camera, and paint-style tools built on `onMouseDown` reacted to right clicks. Right clicks stay on the `onRightClick` path; the middle button is left to the browser.
- ea61e71: Emit `.cjs`/`.mjs` build output so dist files match the `exports` map in package.json. Previously `require` resolved to a non-existent `dist/index.cjs`.
- Updated dependencies [8fe841d]
- Updated dependencies [87614ab]
- Updated dependencies [c4c5c01]
- Updated dependencies [030cbdd]
- Updated dependencies [204ec08]
- Updated dependencies [a959abc]
- Updated dependencies [b8e76ca]
  - @canvas-tile-engine/core@0.8.0

## 0.3.0

### Minor Changes

- 153eacc: Add `ImageItem.opacity` (0..1, default 1) for per-item image transparency - ghost/preview placements in editor-style apps no longer need a custom draw function that duplicates the engine's aspect-fit math.

  Applies in all four renderers, including the static image cache paths (`drawStaticImage`) and spritesheet frames. On the WebGL renderer, items with different opacities split the texture batch - keep same-opacity items grouped for best performance.

- fafe337: Non-square rectangles: `Rect` gains `width` / `height` (world units, both default to `size`, so existing square rects are unchanged). One 4x2 zone floor no longer needs thousands of one-cell rects or a custom draw function.

  - Origin anchoring works per axis (cell mode centers the box on the anchor cell, self mode anchors to the box itself); rotation spins around the box center; `radius` corner rounding works as before.
  - Viewport culling uses the `max(width, height)` extent and spatial-index bounding boxes account for the per-axis dimensions, so wide/tall bars are not culled while still reaching into view.
  - Static caches (`drawStaticRect`) compute their offscreen bounds from the per-axis dimensions.
  - Applies identically in all four renderers. `width`/`height` are Rect-only: Circle keeps `size` as diameter, Image keeps its aspect-fit `size` box.

- 1be475c: Text sizing: `size` now means true world-unit height, and a new `fontPx` mode renders zoom-independent labels.

  **Breaking:** text drawn with `size` renders ~3.3x larger than before. The previous implementation applied an undocumented `* 0.3` factor (`px = size * scale * 0.3`); pixel height is now exactly `size * scale`, matching the documented contract ("font size in world units"). To keep the old visual size, multiply existing `size` values by `0.3`.

  **New:** `Text.fontPx` renders text at a fixed pixel size regardless of zoom, for labels that must stay readable at any zoom level (map labels, names). Takes precedence over `size` when both are set. Viewport culling accounts for the fixed-size label's world-space extent (`fontPx / scale`).

### Patch Changes

- Updated dependencies [ff94c7a]
- Updated dependencies [153eacc]
- Updated dependencies [fafe337]
- Updated dependencies [38a5d18]
- Updated dependencies [1be475c]
  - @canvas-tile-engine/core@0.7.0

## 0.2.0

### Minor Changes

- 79db244: Adapt scale limits to the container in responsive modes so the camera never lands outside the gesture-reachable zoom range after a resize.

  - `ICamera` gains `setScaleLimits(minScale, maxScale)`; `Camera` limits are now mutable and setting them clamps the current scale into the new range.
  - `"preserve-viewport"` rescales `minScale` with the base scale (it acts as a zoom-out factor of the configured `scale`), while `maxScale` keeps its configured px value as a zoom-in quality cap — lifted only when the base scale itself exceeds it. The wrapper no longer gets CSS `min-width`/`max-width` derived from the scale limits, so the canvas can shrink and grow with any container instead of overflowing narrow layouts.
  - `"preserve-scale"` lowers the minimum zoom limit to track the scale at which finite `bounds` fit the viewport, keeping intents like "minScale shows the whole board" valid at every container width. The limit is never raised above the current scale, and configs without finite bounds keep their limits unchanged.
  - Responsive resizes now update the viewport size before mutating the camera, so bounds clamping during a resize uses the new dimensions.
  - `"preserve-viewport"` resizes that change the scale now fire `onZoom` with the new value (matching wheel/pinch and programmatic zoom changes), so scale-dependent app logic keeps working across container resizes. The initial responsive sizing runs during engine construction before callbacks attach; read the starting value with `getScale()` after mount.

### Patch Changes

- Updated dependencies [79db244]
  - @canvas-tile-engine/core@0.6.0

## 0.1.1

### Patch Changes

- Updated dependencies [35f9532]
  - @canvas-tile-engine/core@0.5.0
