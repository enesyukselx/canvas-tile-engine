# Changelog

## 0.13.0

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

## 0.12.0

### Minor Changes

- 60f732a: Behavior change: an interactive surface is now a keyboard tab stop by default, and arrow keys pan it. `accessibility.focusable` defaults to `true` whenever any pointer interaction is enabled (or `eventHandlers.keyboard: true`) and to `false` when `eventHandlers.keyboard` is `false`, so on upgrade every map, board and editor gains a `tabindex` it did not have — tab order shifts, and an app with a global `outline: none` reset would show an invisible stop if the engine did not ship its own `:focus-visible` outline. Set `accessibility: { focusable: false }` to opt out.

  Keyboard control MIRRORS the pointer gates rather than adding a third axis: arrows pan only if `eventHandlers.drag` is on, `+`/`-` zoom only if `zoom` is on, `Enter`/`Space` activate only if `click` is on. Every event handler defaults to `false`, so a deliberately static board is unaffected. `eventHandlers.keyboard: true` forces the bindings on, `false` off, and the object form sets the step sizes (`panPx` default 80, wins over `pan`; `zoomFactor` default 1.5).

  `Enter`/`Space` fire the EXISTING `onClick` at the viewport center rather than a new callback — the coordinates are truthful, since the center is genuinely where the activation points. `onClickCallback` gains a trailing optional `info?: { source: "pointer" | "keyboard" }`; existing three-argument callbacks stay assignable, but a test asserting the exact call arity will see the new argument.

  `preventDefault` runs only for a key the engine consumed. `Tab`, `Escape`, `Home`, `End`, `PageUp` and `PageDown` are never captured, so the surface can never become a keyboard trap, and Ctrl/Meta/Alt combinations are ignored so browser and screen-reader shortcuts keep working (Shift is honored only on the zoom keys, since `+` and `_` _are_ Shift+`=` and Shift+`-`). Keyboard zoom reports through `onZoom` only, never `onWheel`.

  New API: `accessibility.label` / `.description` / `.role` / `.focusable`, `eventHandlers.keyboard`, `engine.setAccessibility(patch)` / `engine.onAccessibilityChange(listener)`, and the `AccessibilityRole` / `KeyboardConfig` / `ClickInfo` types. `role` is a narrow union (`"region" | "image" | "application"`) rather than an ARIA passthrough, because widening a union later is free while narrowing a shipped string is a compile break. There is no default accessible name: with no `label`, neither `aria-label` nor `role` is written.

- ffb207a: Throw the documented `ConfigValidationError` for invalid config and runtime arguments. The constructor, `setScale`, `goScale`, `setScaleLimits`, `setBounds`, `setCenter`, `goCenter`, `fitBounds`, `fitScale`, `setAccessibility` and `setReducedMotion` already promised it in their JSDoc but threw a plain `Error`. The class is a new export of core, re-exported by the React and React Native bindings, so `error instanceof ConfigValidationError` now works. Messages are unchanged and keep the `[CanvasTileEngine] Invalid config:` prefix, but `error.name` changes from `"Error"` to `"ConfigValidationError"`. `drawGridLines` still throws a `RangeError` for an invalid `cellSize`.
- bcea4b7: feat: `clip` — confine a draw registration to a world rectangle

  - Every draw method takes `clip` in its options, and every React/React Native draw component takes it as a prop: a world rectangle the registration is confined to. Nothing it draws paints outside, and nothing outside it hit-tests. That covers a chart's plot area, a minimap frame, or any "this layer belongs inside that box" region — none of which could be expressed before without dropping into `addDrawFunction` and calling `ctx.clip` by hand, which only clips one of the four renderers (on WebGL that context is the text overlay, so the GPU primitives ignored it entirely).
  - **World (item) space**, the same coordinates `fitBounds` and `itemsBounds` use (cells `0..N-1` span `-0.5..N-0.5`), so a clip pans and zooms with the scene. It is not the raw pointer space `hitTest` and `hitTestRect` take, which is half a cell off. For a chart plot area that is the behavior you want: the axes drawn outside the clip keep their position relative to the data, and panning cannot smear the series across them.
  - Applies to every draw kind, `drawGridLines`, the `drawStatic*` variants and `addDrawFunction` included.
  - **Hit testing follows the clip**, or clipped-away items would stay clickable. Point queries reject before any geometry work; marquee queries are narrowed to the overlap rather than skipped when they miss, so a selection half inside the clip cannot reach what is cut away. `padding`/`paddingPx` deliberately do not widen a clip: they grow an item's own tap target, and a target that is not drawn has nothing to grow.
  - Axis-aligned rectangles only. An arbitrary shape would need the stencil buffer on WebGL, where path fills already live, so the scope stops at what all four renderers can do identically.
  - The React `clip` prop is compared **by value**, unlike `items`, so an inline object literal does not re-register the draw call on every render.

  Purely additive: a registration without a `clip` behaves exactly as before.

  Internally each renderer supplies a clip adapter to the shared layer manager, which applies it inside the `save()`/`restore()` pair every draw callback already runs in. The layer manager stays free of coordinate math because the renderers genuinely need different spaces — CSS pixels for a Canvas2D or Skia path clip, device pixels measured from the bottom for a WebGL scissor. WebGL cuts on both of its surfaces: the scissor for batched primitives, an ordinary path clip for the 2D overlay that carries text and custom drawing.

- 819dd99: `fitBounds` now reports what it did instead of failing silently. It returns `{ scale, fitted }`: the scale the fit targets after clamping, and whether the whole rectangle actually ends up visible. `fitted` is `false` only when `minScale` floors the fit — the area needs a smaller scale than the configured minimum, so the view shows less than was asked for and nothing previously signalled that. Clamping at `maxScale` still leaves the rectangle fully visible, so it stays `true`.

  The new `FitBoundsResult` type is exported from all three packages. On the React and React Native handles `fitBounds` returns `undefined` before mount, where there is no engine to fit. Existing callers that ignore the return value are unaffected.

- 164e37d: feat: gradient fills — `fillStyle` takes a `Paint`, not just a color string

  - `fillStyle` on shapes (`Rect`, `Circle`) and on `PathStyle` now accepts a linear gradient as well as a CSS color string. This is what an area chart, a fading bar, or a shaded zone needed, and what previously had to be faked by drawing the ramp out of many shapes.
  - `strokeStyle` and text fills stay color strings, deliberately. A stroke has no box to normalize a gradient axis against, and "along the stroke" and "across the stroke" are equally fair readings of the same axis, so the ambiguity stays out of the API rather than being answered differently by each renderer.
  - **Box units are the default and make a gradient object reusable.** `{ from: { x: 0, y: 0 }, to: { x: 0, y: 1 } }` means "top to bottom" for every item that uses it, whatever its size, position, or rotation — a rotated shape's ramp turns with the shape. `units: "world"` places the axis in world coordinates instead, so neighbouring items each show their own slice of one scene-spanning ramp and it moves with the camera.
  - Stops are normalized before painting: offsets clamped to `0..1` and sorted ascending, with stops sharing an offset keeping their authored order so a hard color break stays hard. An empty list paints nothing; a single stop paints flat. Both properties are load-bearing rather than defensive — Canvas2D's `addColorStop` throws on an out-of-range offset and Skia's `MakeLinearGradient` expects ascending positions.
  - Identical output on all four renderers, arbitrary stop counts and any axis angle included, so swapping `RendererCanvas` for `RendererWebGL` stays the one-line change it is documented to be. WebGL gets there with a ramp texture plus a per-vertex gradient parameter: the parameter is affine in position, so interpolating it is exact however many stops the ramp has, and the stop count never touches the vertex count.
  - `drawStatic*` accepts gradients too, with the caveat their cache already carries: it is recorded at one scale, so a `"world"` axis is baked at the scale the cache was built with.
  - Core exports the shared resolution helpers the renderers agree through: `isGradient`, `normalizeStops`, `gradientAxisPx`, `gradientT`, and `paintKey`. Keys are structural, so a gradient spec rebuilt inline inside a `styleOf` callback still hits each renderer's cache.

  Purely additive: every existing `fillStyle` string renders exactly as before.

- 576f4b7: feat: itemsBounds — the rectangle `fitBounds`/`fitScale` ask for

  - New pure helper `itemsBounds(items)`: the world rectangle enclosing a list of items, or `null` when nothing in the list has bounds. Replaces the hand-rolled min/max reduce every "fit to selection" flow needed. Returns `Bounds | null`, so the call is guarded: `const b = itemsBounds(selected); if (b) engine.fitBounds(b, { paddingPx: 24 });` — an empty selection should not move the camera.
  - Every item kind fits in one list, mixed freely, so `hitTest`/`hitTestRect` results go straight in with no filtering: `Rect`/`Circle`/`Text`/`ImageItem` contribute `width ?? size` by `height ?? size` world units (default 1) centered on the anchor, `Line` its two endpoints, `PathItem` its vertex box (`points`) or control-point hull (`commands`). Items that draw nothing — a path with fewer than two points, an empty command list — are skipped rather than counted.
  - `pathItemBounds(item)` is exported as the single-path building block.
  - Deliberately camera-independent, so it leaves out `origin` offsets and `rotate` (both stay within half an item of the box — add `padding` for slack), `sizePx`/`fontPx` (pixel sizes have no world extent without a camera scale), and measured text: a `Text` item contributes its `size` box, not its glyph extents, because core carries no font metrics.
  - Re-exported from `@canvas-tile-engine/react` and `@canvas-tile-engine/react-native` alongside `gridToSize`/`fitScale` (with the `BoundedItem` type).

- 55af19c: Add keyed `ItemCollection` sources for dynamic rect, circle, image, text, line, and path drawings. Insert, update, remove, and batch items without replacing the draw registration, with incremental spatial-cache updates and synchronous hit testing. Collection hit results include a stable key.

  Add coalesced `requestRender()` scheduling with automatic repaint after collection changes and lifecycle-safe subscription cleanup. React and React Native components and handles accept collections and share the engine's repaint scheduler. Existing single-item, array, static, and sprite inputs remain compatible; custom renderers opt into collection updates through `IDrawAPI.applyDrawChanges`.

- c3a6381: Fix: the config snapshot the React and React Native handles return before the engine mounts no longer contradicts the engine's own defaults.

  `engine.getConfig()` answers with a default snapshot until the engine attaches, and that snapshot was a hand-written copy of the defaults that had drifted from what `Config` actually resolves: it reported `eventHandlers.drag: true` and `zoom: "pointer"` where the engine defaults both to off, and `debug.eventHandlers.*: false` where the engine defaults them to on. Code that read the handle before `isReady` — to decide whether panning is enabled, or to initialise a zoom control — got values that flipped the moment the engine mounted. The snapshot was also returned by reference and unfrozen, unlike `Config.get()`'s deeply frozen one, so a consumer mutating it corrupted every later pre-mount call.

  The pre-mount snapshot is now produced by the engine's own normalization and is deeply frozen, so no field can disagree with a mounted engine. It still describes an _unconfigured_ engine (`scale: 1`, zero size, matching the pre-mount `getSize()`) because the handle cannot see the `config` you pass to the component — so `minScale`/`maxScale` are `0.5`/`2` rather than your scale's limits. Read config-derived values after `isReady`.

  `@canvas-tile-engine/core` exports the normalization behind this as `normalizeConfig(config)`: it fills every optional field with its default and returns the deeply frozen snapshot, without validating (`new CanvasTileEngine(...)` still validates what it is given). `normalizeConfig({ scale: 32, size }).minScale` is `16`. It also no longer freezes the `bounds` and `coordinates.shownScaleRange` objects you pass in — those are copied into the snapshot now, matching what `updateBounds` already did.

- e0c6ed3: feat: pixel sizing for `Rect` and `fontWeight` for text

  Two gaps in the same corner of the item API, both about a value that should not scale with zoom.

  - **`Rect.sizePx` / `widthPx` / `heightPx`.** Rect was the only anchored primitive without a pixel size — `Circle` has `sizePx`, `ImageItem` has `sizePx`, `Text` has `fontPx` — so a marker that must stay a fixed size on screen could not be a rectangle. Because Rect already carries `width`/`height`, the per-axis fields come along too: a shared-only `sizePx` would just move the asymmetry. Resolution order per axis is pixels before world units and specific before shared: `widthPx` → `sizePx` → `width` → `size`. Hit testing follows the drawn box on both axes, and culling re-evaluates it per frame because a pixel-sized box grows in world units as the camera zooms out.
  - **`Text.style.fontWeight`.** Accepts `"normal"`, `"bold"`, and the numeric `100`–`900`. Canvas2D's font shorthand also takes the relative `bolder`/`lighter`, but Skia has no equivalent, so they are excluded rather than silently ignored on native. An unset weight is omitted from the font shorthand entirely rather than emitted as `"normal"` — the CSS shorthand resets every property it does not list, so an unconditional weight would change what existing callers get.

  Both are additive; existing items render exactly as before.

  The `drawStatic*` variants ignore the pixel sizes, matching how `drawStaticCircle` already ignores a circle's `sizePx`: a cache is recorded at one scale and blitted afterwards, so a screen size cannot hold across zooms. On WebGL, where statics are aliases of the dynamic path, `drawStaticRect` strips the fields itself so the four renderers stay identical and the hit box (registered with `ignoreSizePx`) keeps matching what is drawn.

  New core helpers `resolveBoxPx`, `resolveBoxWorld` and `maxPxExtent` are exported alongside the existing `resolveSizePx`/`resolveSizeWorld` pair.

- 91b4014: Behavior change: engine-driven camera animation now honors the OS reduced-motion setting by default. `accessibility.reducedMotion` defaults to `"auto"`, so on upgrade every app whose users enable "reduce motion" silently loses animated `goCenter`, `goScale`, `fitBounds` and `resize` — they land instantly instead. That is the feature, but nobody opted into it: set `accessibility: { reducedMotion: false }` (or call `engine.setReducedMotion(false)`) to keep animating regardless of the OS.

  Reduced motion **overrides an explicitly passed `durationMs`**. `goCenter(x, y, 800)` lands instantly when the preference is on; there is no per-call escape by design, because a hard-coded duration is exactly what the preference exists to suppress.

  Scope is the engine's own camera animation only. `SpriteAnimator` and anything the app draws itself are untouched — call `animator.stop()` yourself if you need WCAG SC 2.2.2.

  New API: `accessibility.reducedMotion` config, `engine.setReducedMotion(value)`, `engine.getReducedMotion()`, and the `ReducedMotionSetting` / `AccessibilityConfig` / `MotionPolicy` types. `getConfig().accessibility.reducedMotion` reports the preference as configured (possibly `"auto"`), so a persisted snapshot never turns "follow the OS" into a permanent choice; `getReducedMotion()` is the resolved value.

  Breaking for direct `AnimationController` users: it is exported from this package and now takes a required 4th constructor parameter, the motion policy (pass the engine's `Config`, or any `{ getReducedMotion, effectiveDuration }`). Deliberate — the compile error is what keeps the engine and the three renderers consistent. `Required<CanvasTileEngineConfig>` also gains a required top-level `accessibility` key, which only affects code constructing that type by hand.

- e7509c1: feat: `responsive: "fill"` — the mode that hands both axes to the container

  - New responsive mode alongside `"preserve-scale"` and `"preserve-viewport"`. The wrapper gets `width: 100%` and `height: 100%`, the scale stays fixed, and the visible world area follows the container on both axes. This is the mode a canvas embedded in a panel, grid cell, or split pane needs: the existing modes each pin the height (`"preserve-scale"` to `config.size.height`, `"preserve-viewport"` to the configured width/height ratio), so neither could fill a box whose height is decided by the layout.
  - `config.size` only seeds the first frame in this mode. `engine.resize()` and `eventHandlers.resize` stay ignored while any responsive mode is active, unchanged.
  - Scale limits follow the `"preserve-scale"` rule, now with the height participating: with finite `bounds`, a shorter container lowers the minimum limit through the vertical fit as well as the horizontal one, so "minScale shows the whole board" survives a resize in either direction.
  - The container must have a definite height, because the wrapper cannot supply one — the canvas inside it is absolutely positioned, so its content height is zero (a flex or grid child also needs `min-height: 0`). A collapsed container would otherwise render a silently blank canvas, so a zero-height first measurement warns once.
  - Purely additive: existing configs are untouched, and the renderers pick the mode up through the shared DOM sizing watcher with no per-renderer branching.

### Patch Changes

- e1ea988: Synchronize React Native's native gesture blocker with runtime `setEventHandlers()` changes without waiting for a painted frame. Callback-only interactions now also track adding or removing `onMouseDown` and `onMouseUp` props immediately, and config subscriptions are cleaned up on unmount.
- 991565f: fix: a draw `clip` now accepts its corners in any order, like `hitTestRect`. An axis given max-first (`{ minX: 7, maxX: 1, ... }`) is swapped before the clip reaches the renderer and the hit tester. Before, the renderers disagreed on such a clip: Canvas2D, server and Skia painted the sorted rectangle, WebGL dropped its GPU-drawn primitives (rects, circles, images, lines, paths, grid lines) but still painted text and custom draws, and hit tests never matched on any renderer. A clip edge that is `NaN`, infinite or not a number now throws a `ConfigValidationError`, before anything is registered or an existing registration with the same id is replaced.
- 8b12a12: Correct the `clip` option's documentation: it takes item-space coordinates like `fitBounds` and `itemsBounds`, not the raw pointer coordinates that `hitTest` and `hitTestRect` take.
- dc94208: Keep browser mouse drags active outside the canvas until release, without duplicate movement or release callbacks on re-entry. Cancel interrupted mouse and touch gestures on lost buttons, window blur, renderer teardown, and touchcancel without generating clicks or leaving stale drag/pinch state. Preserve immediate onMouseLeave notifications, release active presses once, and isolate touch gestures to contacts that started on the canvas.
- 2254087: Give each `exports` condition a type declaration of its own module format: `import` now resolves to `dist/index.d.mts` (ESM) and `require` to `dist/index.d.ts` (CommonJS). Before, TypeScript read the CommonJS declaration for ESM imports too (flagged as "Masquerading as CJS" by arethetypeswrong and by publint), so with `moduleResolution` set to `NodeNext` or `bundler` it accepted a default import such as `import engine from "@canvas-tile-engine/core"`. No package has a default export, so that import then failed in Node or in the bundler. TypeScript now reports it at compile time; use named imports. The JavaScript entry points, the top-level `types` field and the declarations' contents are unchanged.
- 819dd99: Fix: `fitBounds(bounds, { durationMs: 0 })` no longer loses to an animation that is still running. The instant path writes the camera directly instead of going through the `AnimationController`, so unlike `goCenter`/`goScale` it never cancelled anything — an in-flight move or zoom kept interpolating on the next frame and dragged the view back off target. `fitBounds(a, { durationMs: 500 }); fitBounds(b, { durationMs: 0 });` jumped to `b` and then slid back toward `a`. The instant path now cancels the move and zoom animations before applying.
- f6c4f64: Fix: `onZoom` no longer fires on wheel and pinch gestures that leave the scale unchanged.

  Every camera-mutating API on the engine — `setScale`, `goScale`, `zoomIn`, `zoomOut`, `setScaleLimits`, `fitBounds` — already compares the scale before and after and skips the callback when clamping made the change a no-op. The gesture path did not: `handleWheel` and the pinch branch of `handleTouchMove` called `onZoom(camera.scale)` unconditionally. A user sitting at `maxScale` and still scrolling got one `onZoom` with the same scale per wheel event, so anything non-idempotent behind it — a React `setState`, an analytics event, a fetch for a new tile level — fired repeatedly for a zoom that never happened. A pinch that held its finger distance did the same.

  Both gesture paths now capture the scale before zooming and notify only on an actual change, matching the programmatic paths and the documented contract. `onWheel` is unaffected: it reports the input gesture, and is explicitly documented to fire at a limit.

- e448607: A gradient fill whose axis has zero length (`from` and `to` on the same point) now paints nothing on every renderer, whatever its stops. That is the Canvas2D rule and what a browser already did. Before, the server and React Native Skia painted the last stop flat and WebGL painted the first stop flat. Core's `gradientT` and `LinearGradient` documentation now states this instead of claiming the first stop is painted.
- 6015336: Document that the grid line width is in screen pixels. The `drawGridLines` JSDoc now describes `lineWidth`, `strokeStyle` and `layer`, and `<GridLines lineWidth>` gets the same note: unlike the world-unit `lineWidth` of rects, lines and paths, a grid line width does not scale with zoom, and a width below 1 draws a fainter hairline instead of a thinner line. The JSDoc example `drawGridLines(50)`, which drew a line every 50 world units, now shows a 1-unit grid. No runtime change.
- 55af19c: fix: `drawImage` now forwards `clip` to the renderer. Clipped dynamic image registrations previously hit-tested inside the clip but still painted outside it; static images and every other draw kind were unaffected.
- 9843392: `itemsBounds` now accepts the same item sources as the draw calls: readonly arrays and `ItemCollection`s, whose current items are read at call time. Passing a collection or a `readonly` array used to be a TypeScript error, and in plain JavaScript a collection threw "items is not iterable".
- 528d8c2: Refresh cached command-path hit geometry when a path is registered again, including in-place command edits and path objects shared across draw registrations.
- 768c80a: Return live camera scale limits from `getConfig()` after responsive sizing while retaining authored scale and size internally, preventing repeated-resize drift. Preserve-viewport resizing now honors runtime `setScaleLimits()` replacements and keeps the adapted range ordered when a replacement minimum exceeds the original base scale.
- 9843392: Handle negative and `NaN` sizes the same way on every renderer. Sizes must be zero or positive: a negative or `NaN` `size`, `width`, `height`, `sizePx`, `widthPx` or `heightPx` now empties the whole item, so it paints nothing (no fill, no border) and never hits. Before, each renderer did something different. Browser Canvas2D threw `IndexSizeError` for a negative circle size on every frame, and `drawStaticCircle` threw at registration. On the server, `drawStaticCircle` with a `NaN` size aborted the Node process with a native `@napi-rs/canvas` panic. WebGL drew a broken outline for a negative rect. Images were mirrored on the server and WebGL and missing on React Native. Hit tests matched some negative items and missed others. To grow a bar the other way, keep its extent positive and move its `origin`.

  Related fixes:

  - An item whose size resolves to 0 now never hits, even with `padding`. A rect with one zero side and a positive other side is unchanged: it still strokes as a line.
  - WebGL no longer leaves a faint dot for a circle of size 0.
  - A `NaN` size in a hit-test registration of more than 500 items no longer hides the other items from `hitTest`.

- b0e6016: Allow strict Node-only TypeScript consumers to import core and the server renderer
  without the DOM library or `skipLibCheck`. Resolve browser-specific generic defaults
  from the consumer's available globals, preserving exact DOM types in web projects
  and native renderer inference elsewhere. Use structural bounds for camera zoom.
- 9843392: Handle non-finite positions the same way on every renderer. Positions must be finite: an item whose `x` or `y` is `NaN` or infinite now paints nothing and never hits, and the rest of its draw call is unaffected. The same applies to a line with such an endpoint and to a `points` path with such a vertex, which is skipped as a whole. Before:

  - On the server, `drawStaticCircle` with an item at `NaN` aborted the Node process with a native `@napi-rs/canvas` panic.
  - One such item broke its whole static draw. On React Native Skia the `drawStatic*` layer painted nothing at all. On Canvas2D and the server the cache bitmap became `NaN`-sized, or the cache was disabled for an infinite position.
  - A `points` path with a bad vertex drew differently per renderer: Canvas2D dropped just that vertex, Skia the whole path, WebGL the segments around it. An infinite line endpoint was not culled.
  - One `NaN` position in a hit-test registration of more than 500 items hid every other item from `hitTest`, and `hitTestRect` could match items at `NaN`.

- 6015336: Describe each package accurately on npm. `core` and `renderer-canvas` had the same description and keywords, and the WebGL and Skia renderers reused that template, so npm search could not tell the engine from its renderers. `core` is now described as the renderer-agnostic engine, and each renderer as a renderer that is used together with `@canvas-tile-engine/core`, each with its own keywords.
- e56e06c: Preserve item registration order in spatial-index query results. Draw calls with more than 500 items now retain the same overlap and transparency order as smaller arrays, keeping the painted top item consistent with hit testing. Ordering also remains stable across incremental loads, viewport subsets, repeated item references, and clearing and reloading the index.
- 5b4aebb: fix: handle a path `arc` with a negative `radius`, and any non-finite path command value, the same way on every renderer. A `drawPath` item whose `commands` hold a negative arc radius or a `NaN`/infinite number now paints nothing and never hits. That includes items added later through an `ItemCollection` and commands edited in place. A zero radius stays valid.

  Before, each renderer did something different with the same item:

  - In the browser, Canvas2D threw `IndexSizeError` from `arc()` on every frame. The rest of the frame never painted (later layers, `onDraw`, overlays), and the canvas state stack leaked.
  - On the server, an arc with a `NaN` or infinite center aborted the whole Node process with a native `@napi-rs/canvas` panic. A negative radius dropped only the arc.
  - WebGL filled a coarse copy of the arc mirrored through its center.
  - Skia dropped the arc for a negative radius and the whole path for a non-finite value.
  - Hit tests matched the mirrored shape.

  `pathCommandsBounds` and `pathItemBounds` return `null` for such a list, so `itemsBounds` skips it, and `flattenPathCommands` returns no subpaths. `traceCommands` traces nothing for it, and never hands `arc()` a negative radius or a non-finite value. A rounded `points` path with a `NaN` vertex no longer aborts the server either: the corners next to it join straight.

- e448607: Correct the `PathStyle.fillStyle` documentation: a path gradient's `"box"` units are relative to the path's conservative box (every vertex and control point, plus the full circle of each arc), not a tight bounding box. Curves and partial arcs can sit well inside that box and show only part of the ramp; use `units: "world"` to place it exactly.
- 9248746: Keep the world point beneath a moving pinch midpoint stable when zooming and panning together in pointer zoom mode. Apply the previous-to-current midpoint transform with the effective zoom scale before constraining camera bounds, including at zoom limits. Center zoom mode continues to ignore midpoint movement.
- 6384228: Honor `SpriteAnimator.stop()` and `start()` calls from frame callbacks, including the immediate first frame and the last frame of non-looping playback. Stopped or replaced runs no longer schedule frames or fire completion callbacks, and stale animation-frame callbacks cannot interfere with a newer run.
- 467b077: Fix: `Text` and `ImageItem` inherited `origin` and `radius` from `DrawObject` without any renderer reading them, so both fields typechecked and silently did nothing — `{ x, y, text: "A", origin: { mode: "self", x: 0, y: 0 } }` and `{ x, y, img, radius: 8 }` looked like they should work but were dropped on every renderer. `Text` now omits `origin` and `ImageItem` now omits `radius`, matching the pattern `Circle` already used for `rotate`/`radius`. Type-only change; if either is meant to be supported later, that's a separate feature.
- d9db031: Make instant center and zoom commands cancel the corresponding camera animation without stopping a concurrent animation on the other channel. Ignore stale frames and prevent animations interrupted from camera callbacks from rescheduling or firing their completion callback.
- 94ab3ac: Reject invalid grid intervals synchronously with a `RangeError` in the engine and every renderer's draw API. `cellSize` must be a positive finite number, preventing negative intervals from hanging grid rendering. A rejected same-id registration leaves the previous draw intact; positive fractional intervals remain supported.

## 0.11.0

### Minor Changes

- d35db27: feat: fitScale — content-driven scale limits

  - New pure config-time helper `fitScale(bounds, size, options?)`: the scale (pixels per world unit) at which a world rectangle exactly fits a viewport — the `gridToSize` of free-form content. Derive `scale`/`minScale` from content bounds instead of hand-tuning constants that need recalibration whenever the content size changes; only `maxScale` stays a deliberate choice (a content-resolution quality cap no bounds can imply). Options mirror `fitBounds`: `padding` (world units) or `paddingPx` (screen pixels, wins). The result is unclamped — apply your own min/max policy.
  - `fitBounds` now delegates its target-scale computation to the same shared implementation, so a scale derived from `fitScale` is exactly the scale `fitBounds` targets before scale-limit clamping — the two cannot drift.
  - Re-exported from `@canvas-tile-engine/react` and `@canvas-tile-engine/react-native` alongside `gridToSize` (with the `FitScaleOptions` type).

- 3696d8c: feat: fitBounds paddingPx — screen-pixel fit margin

  `fitBounds` options accept `paddingPx`, a screen-pixel margin kept free on every side of the viewport. The existing world-unit `padding` grows the fitted area, so its visual margin scales with the content — frame a 10x larger board and the padding must be manually scaled 10x to keep the same look. `paddingPx` shrinks the viewport instead: "24px of air" frames a 3-cell selection and a 10k-cell board identically, which is what fit-to-selection UI almost always wants (and how map libraries specify fit padding).

  Follows the engine-wide unit convention (`lineWidth`/`lineWidthPx`, `hitTest`'s `padding`/`paddingPx`): plain value is world units, the `*Px` variant is screen pixels and wins when both are set. Validation matches `padding` (non-negative finite, `ConfigValidationError` otherwise); a `paddingPx` too large for the viewport clamps to at least 1px of fit area per axis and the result rides the scale limits.

- 77d471c: feat: hitTest: false — per-registration hit-testing opt-out

  - Every engine draw method's options (and a new `options` parameter on the static draw helpers) accept `hitTest: false`, keeping that registration out of `hitTest`/`hitTestFirst`/`hitTestRect` — the `pointer-events: none` of the draw API. Decorative content (floor tiles, background images, zone overlays) is declared once at registration instead of being filtered at every query site, so a marquee over the board selects units, not the floor.
  - Opted-out registrations skip hit-registry bookkeeping entirely: large decorative sets stop paying the hit-side spatial-index cost. Re-registering under the same `id`/`cacheKey` with the flag changed toggles participation atomically.
  - React and React Native: all draw components that participate in hit testing (`Rect`, `Circle`, `Image`, `Sprite`, `Line`, `Path`, `StaticRect`, `StaticCircle`, `StaticImage`) accept a `hitTest` prop, and the imperative handle's `drawImage`/`drawStatic*` signatures take the new options parameter.
  - Purely core-side mechanics — no renderer package is involved. Text and custom draw functions never entered hit testing and are unaffected.

- 2670beb: feat: per-item Line style

  - `Line` items accept an optional `style?: LineStyle`, overriding the call-level `drawLine` style per item — mixed-style batches no longer need one `drawLine` call per style, and the last primitive without item-level styling joins the Rect/Circle/Path/Text convention. The call-level style stays as the batch default; `styleOf` decorations still overlay both at paint time.
  - Because item styles are registration-time (unlike paint-time `styleOf` decorations), they may change `lineWidth`/`lineWidthPx`: hit testing resolves the item's own stroke width, so a thick line gets a matching hit area — the first way to give individual lines their own width. Renderers resolve the painted width from these same registration-time layers only, so a width smuggled past the decoration types at runtime (JS callers, non-literal returns) can never desync the painted stroke from the hit corridor.
  - Styles overlay unit pair by unit pair via the new shared `overlayLineStyle` helper (exported from core): a layer that sets either field of a pair (`lineWidth`/`lineWidthPx`, `lineDash`/`lineDashPx`) replaces the whole pair, so an item's world-unit value is never shadowed by the batch's `*Px` value. This also fixes a latent `styleOf` merge bug where a dash decoration could be shadowed by a call-level `lineDashPx`.
  - Renderer batching is preserved: runs of lines on the shared batch style still collapse into a single stroke (Canvas2D/server); items with their own style stroke solo, exactly like decorated items already did. WebGL maps overrides onto its per-instance color/width/dash; Skia mutates and restores the shared stroke paint.

- b9b2e0e: refactor: dedupe origin-offset math into `resolveOrigin`/`computeOriginOffset`, newly exported from `@canvas-tile-engine/core` and shared by all renderers and hit testing. No behavior change.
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

## 0.10.0

### Minor Changes

- e79724c: feat: id-based draw registration replace

  - Every engine draw method (`drawRect`, `drawCircle`, `drawImage`, `drawText`, `drawPath`, `drawLine`, `drawGridLines`, `addDrawFunction`) now accepts an optional `options: { id }` last parameter. Re-registering with the same `id` atomically replaces the previous registration (draw callback plus hit-test entries) instead of accumulating alongside it, making state-driven redraw code idempotent without handle bookkeeping. Ids share one namespace across draw kinds and layers; within a layer, a replaced registration re-enters at the end of the draw order.
  - Static draw methods (`drawStaticRect`/`drawStaticCircle`/`drawStaticImage`) treat their `cacheKey` as the registration id: calling again with the same key replaces the previous registration and invalidates its offscreen cache. Previously both registrations accumulated, and a stale cache could be blitted when the new items had unchanged world bounds and scale.
  - Removing a static registration (`removeDrawHandle`, `clearLayer`) now also drops its offscreen cache, and `clearAll` clears all static caches — no more orphaned caches or stale reuse after re-registering the same key.

- dae6f9b: feat: styleOf — paint-time decoration without re-registration

  - The dynamic engine draw methods (`drawRect`, `drawCircle`, `drawText`, `drawLine`, `drawPath`) accept an optional `styleOf` callback in their `options`. It runs per item on every frame at paint time; the returned fields overlay the item's own `style` for that frame (`undefined` leaves the item untouched). Because it resolves at paint time it reads external state live: mutate a selection/hover set and call `render()` — items are never re-registered and the spatial index never rebuilds, turning selection updates from O(n) alloc + index rebuild into an O(1) state change plus repaint.
  - Decoration types are narrowed where style feeds hit-test geometry: `Line` and `PathItem` decorations exclude `lineWidth`/`lineWidthPx` (and `cornerRadius`/`cornerRadiusPx` for paths), which are resolved at registration time. Rect/circle/text decorations allow the full style. For `drawLine`, `styleOf` overlays the call-level `style` per item — also the first way to give individual lines their own color. Paint order is preserved on every renderer: array order stays z-order (Canvas2D renderers batch undecorated runs contiguously and stroke decorated lines in place), matching hit-test's "later item wins" priority.
  - React and React Native: the `Rect`, `Circle`, `Text`, `Line`, and `Path` components accept a `styleOf` prop. It is read through a ref, so its identity may change on every render at no cost (inline arrows are fine); a change only repaints. `useMemo` discipline now applies to `items` (geometry) only. The imperative `EngineHandle` draw methods also accept the new `options` parameter (including `id`).
  - Static draw methods intentionally do not support `styleOf`: caches replay a recorded picture, so per-frame decoration cannot apply. Changing styles is dynamic content — use the dynamic methods with `styleOf`, or an overlay registration.

## 0.9.0

### Minor Changes

- 3f963dc: Rename the view-center APIs for consistency with the `getScale`/`setScale`/`goScale` family: `getCenter()` (was `getCenterCoords`), `setCenter()` (was `updateCoords`), and `goCenter()` (was `goCoords`). The old names keep working as deprecated aliases — no breaking change — and will be removed in a future major version. The React and React Native engine handles expose both sets.
- 90db398: Add `engine.fitBounds(bounds, options?)`: fit a world-space rectangle into the viewport by centering on it and picking the largest scale that keeps the whole area visible, clamped to the scale limits (including runtime `setScaleLimits`). Options: `padding` (world units, default 0), `durationMs` (default 500, 0 = instant — animates center and scale together), `onComplete`. Rejects non-finite bounds, `min >= max` axes, and negative padding with a `ConfigValidationError`. Exposed on the React and React Native engine handles. Not related to `setBounds`, which restricts camera movement.
- 5ff7617: `hitTestRect` — marquee/box-selection region queries

  `engine.hitTestRect(rect, { layer?, mode? })` returns every item whose geometry intersects (default) or lies fully inside (`mode: "contain"`) a world rectangle, in the same visual-priority order as `hitTest`. Corners may be passed in any order — build them from drag-start/end `coords.raw` values. Geometry is tested exactly: circles as discs (not bounding boxes), rotated rects/images as convex quads, lines as segments, and paths against their flattened subpaths with filled interiors counting and holes excluded. Both React handles expose the same method (empty before mount).

- e9b8aa0: Path v2 phase 2: free-form `commands` — curves, arcs, subpaths, holes

  `PathItem` gains a Canvas2D-style `commands` list (`moveTo` / `lineTo` / `arc` / `quadraticCurveTo` / `bezierCurveTo` / `closePath`; world units, angles in degrees) as the free-form alternative to the `points` polyline. Each `moveTo` starts a new subpath, so one item can be an outline plus holes: under `evenodd` any overlapping subpath punches a hole, under `nonzero` a hole winds opposite its outer ring — Canvas2D `fill()` semantics on every renderer (Canvas2D/server/Skia replay natively; WebGL flattens through a shared core implementation with a 2× scale-bucket cache and fills via multi-ring stencil winding).

  Hit testing follows the same geometry: filled command paths hit on their interior with holes excluded, curves hit on the actual flattened curve, strokes on every subpath. `closed` and `cornerRadius` remain `points`-form sugar — with `commands`, use `closePath` and explicit arcs.

- 4a5eecd: Path v2: free-form `PathItem` paths with fill and hit testing

  `drawPath` (and the React/React Native `Path` component) now accepts `PathItem` objects: `{ points, closed, fillRule, style, data }`. Paths can be closed, filled under a `nonzero`/`evenodd` fill rule, styled per item (stroke, dash, and new `cornerRadius`/`cornerRadiusPx` tangent-arc corner rounding on the shared world-vs-px unit convention), and carry app `data`. The legacy bare-`Coords[]` form with a call-level style keeps working but is deprecated.

  Paths and lines join hit testing: filled paths hit on their interior, unfilled paths and lines hit within half the stroke width of the geometry (resolved against the live camera scale, with a minimum tap width so hairlines stay tappable). `Line` items accept an optional `data` field, and `engine.drawLine` accepts the full `LineStyle` (dash included).

  All four renderers implement the new form with identical corner-arc geometry via the shared `traceRoundedPath`/`cornerArc` helpers, and path fills are exact everywhere: WebGL fills through a two-pass stencil-then-cover pass, so both fill rules match Canvas2D on self-intersecting outlines and translucent fills show no self-overlap seams.

- 92afd33: **Breaking:** removed all deprecated APIs

  - `getCenterCoords()` / `updateCoords()` / `goCoords()` are gone — use `getCenter()` / `setCenter()` / `goCenter()` (same behavior, renamed in the previous release).
  - `drawPath`'s legacy bare-coordinates form (`Coords[]` / `Coords[][]` with a call-level style argument) is gone — pass `PathItem` objects: `drawPath({ points, style }, layer)`. The React/React Native `Path` component loses its `style` prop the same way (`PathItem` carries its own style), and the deprecated `Path = Coords[]` type alias is no longer exported.

- 97cdb9e: Add `engine.setScaleLimits(minScale, maxScale)` for adjusting the min/max zoom limits at runtime, alongside `setScale` and `setEventHandlers`. All zooming (gestures and programmatic) clamps to the new range, and the current scale is clamped into it immediately (firing `onZoom` when it changes). Invalid limits (non-positive, non-finite, or `minScale > maxScale`) throw a `ConfigValidationError`. The React and React Native engine handles expose the new method.
- 4222d1e: **Behavior change:** `setScale` is now anchored at the viewport center, matching `goScale`, `zoomIn`, and `zoomOut`. Previously it anchored at the top-left corner, so the view drifted toward the bottom-right when zooming in — `setScale(n)` and `goScale(n, 0)` produced different views. They are now equivalent. If you relied on the old top-left anchoring, re-position with `setCenter` after the scale change.
- e32b9ee: `sizePx` on Circle/Image and `flipX`/`flipY` on ImageItem

  `sizePx` is the marker-pattern analog of Text's `fontPx`: a fixed screen-pixel size (circle diameter / image box), independent of zoom, taking precedence over the world-unit `size`. Hit testing resolves it against the live camera scale, and culling accounts for pixel items' world extent growing as the camera zooms out. `drawStaticCircle`/`drawStaticImage` ignore `sizePx` on every renderer — static caches replay at a recorded scale, so pixel sizing cannot hold there.

  `flipX`/`flipY` mirror an image around its draw box center — a true mirror, which no rotation can produce (one right-facing sprite serves both directions). They combine with `rotate` (mirror first, rotation second) and spritesheet `sprite` frames, work in static image draws, and don't affect hit geometry.

- be54576: Add an `onWheel` callback for wheel (desktop) and pinch (touch) zoom gestures. Unlike `onZoom`, which reports the resulting scale, `onWheel` reports the input gesture itself: the standard `coords`/`mouse`/`client` payload (the pinch midpoint on touch) plus `{ deltaY, direction, source }`, and it fires even when the scale is clamped at a limit. `deltaY` is negative when zooming in; for pinch it is synthesized as the wheel delta that would produce the same zoom factor, so both sources read on one axis. Requires `eventHandlers.zoom`; no new config flag. Exposed as an engine property, on all interactive renderers, and as an `onWheel` prop in the React and React Native components.

## 0.8.0

### Minor Changes

- c4c5c01: Custom draw callbacks receive ready-made coordinate transform helpers, so user code never re-derives the `(world - topLeft) * scale` formula or the cell-center offset. `addDrawFunction` callbacks (and the React/RN `DrawFunction` children) get a fourth `transform` argument with `worldToScreen(x, y)` (item-space in, integers are cell centers) and `screenToWorld(x, y)` (raw corner-space out, like event `coords.raw`); existing three-argument callbacks keep working.

  **BREAKING:** `onDraw` now uses the same signature as `addDrawFunction`: `(ctx, coords, config, transform)` instead of `(ctx, info)`. Migration: `info.scale` → `config.scale`, `info.width`/`info.height` → `config.size.width`/`config.size.height`, `info.coords` → the `coords` argument.

- 030cbdd: Add `engine.goScale(targetScale, durationMs?, onComplete?)` - animated zoom, the `goCoords` counterpart for scale.

  - Smoothly animates the scale to the target value (default 500ms, `0` = instant), anchored at the viewport center like `zoomIn`/`zoomOut`.
  - Interpolation is geometric (log-space), so the zoom speed feels uniform across the whole range instead of front-loading the zoomed-in half.
  - The target is clamped to `minScale`/`maxScale` up front, so the animation runs toward the effective value instead of saturating at the limit partway through.
  - Fires `onZoom` on every frame that changes the scale and `onCoordsChange`/render per frame; composes with a concurrent `goCoords` animation for fly-to effects.
  - Completes instantly in headless environments (no `requestAnimationFrame`), matching `goCoords`.

- 204ec08: Add `padding` and `paddingPx` to `HitTestOptions` - generous touch targets for `hitTest`/`hitTestFirst` without invisible helper items.

  - `padding` (world units) expands every tested item's hit geometry outward: circles gain radius, rect/image boxes grow on every side (in the item's rotated frame, so rotation keeps working).
  - `paddingPx` (screen pixels) is zoom-independent: the engine converts it with the current scale at query time, so targets stay finger-sized at any zoom. Combined additively with `padding`.
  - The spatial-index query on the 500+ item path widens by the padding too, so no edge candidates are missed.
  - Negative values are treated as 0. React and React Native handles pick the options up automatically (`HitTestOptions` is re-exported from core).

- a959abc: Add an optional `data` field to drawable items (`Rect`, `Circle`, `ImageItem`, `Text`) for attaching arbitrary app data, typed through a new `TData` generic parameter (`Rect<TData>`, `ImageItem<TImage, TData>`, ...) that defaults to `unknown` - fully backward compatible.

  - The engine and renderers never read `data`; it is carried through so `hitTest` results can identify the hit item via `hit.item.data` instead of the position-based `index`, which goes stale when a filtered or re-ordered items array is re-drawn.
  - `hitTest<TData>(point)` / `hitTestFirst<TData>(point)` (core and the React / React Native hook handles) accept a type parameter that types `hit.item.data` on the results - a compile-time assertion, not a runtime check.
  - `HitResult` gains a second generic parameter: `HitResult<TImage, TData = unknown>`.

- b8e76ca: **BREAKING:** `style.lineWidth` and `radius` are now world units and scale with zoom, matching item geometry and Text's `size`/`fontPx` precedent (previously they were fixed screen pixels). Migration: keep old visuals with the new `lineWidthPx`; divide old radius values by your typical scale (e.g. `radius: 8` at scale 40 becomes `radius: 0.2`). GridLines keep their zoom-independent pixel width. This also makes Skia static-picture replay consistent with dynamic drawing instead of a documented quirk.

  **New:** dashed Line/Path rendering via `LineStyle.lineDash` (world units, dashes anchored to the world) and `lineDashPx` (screen pixels). Follows Canvas2D `setLineDash` semantics; the pattern flows continuously around Path corners on every renderer (WebGL tessellates dashes on the CPU). Shared unit resolvers (`resolveLineWidthPx`, `resolveLineDashPx`, `resolveRadiusPx`) are exported from core.

### Patch Changes

- 8fe841d: Close config validation gaps: size limits (`minWidth`/`maxWidth`/`minHeight`/`maxHeight`) now reject NaN, non-number values, and `Infinity` min limits (Infinity stays valid for max limits); bounds now reject NaN and degenerate infinite pairs like `minX: Infinity`, which previously slipped through and silently blanked the canvas via NaN camera math. `-Infinity`/`Infinity` remain valid for unbounded axes.
- 87614ab: Fix `onResize` firing twice after a programmatic `resize()`. The engine mirrors the callback into the renderer, whose resize completion already invokes it; the engine no longer invokes it a second time from its own completion handler. Watcher-driven (responsive/resize-event) notifications are unaffected.

## 0.7.0

### Minor Changes

- ff94c7a: Add `engine.hitTest(point)` and `engine.hitTestFirst(point)` - item-level hit testing for rect, circle, and image items (including the `drawStatic*` variants), answering "which item is under this pointer?" without hand-written lookup maps or manual 0.5-cell offset math.

  - Pass `coords.raw` from event callbacks; origin anchoring, non-square Rect `width`/`height`, image aspect-fit, and rotation are handled internally - the hit box is always the drawn box.
  - Results are `{ item, kind, layer, handle, index }`, ordered by visual priority: higher layer first, then later registration, then later item within a draw call. `index` maps back into the items array passed to the draw call.
  - Optional `{ layer }` filter; draw calls with 500+ items are queried through a spatial index, so hover-frequency hit testing stays cheap at scale.
  - Implemented entirely in core via a registry maintained by the draw delegations - no renderer changes, works identically on every platform.
  - Limitations (v1): Line, Path, and Text items are not hit-testable; like rendering, item position mutations require re-registration to be reflected.

- 153eacc: Add `ImageItem.opacity` (0..1, default 1) for per-item image transparency - ghost/preview placements in editor-style apps no longer need a custom draw function that duplicates the engine's aspect-fit math.

  Applies in all four renderers, including the static image cache paths (`drawStaticImage`) and spritesheet frames. On the WebGL renderer, items with different opacities split the texture batch - keep same-opacity items grouped for best performance.

- fafe337: Non-square rectangles: `Rect` gains `width` / `height` (world units, both default to `size`, so existing square rects are unchanged). One 4x2 zone floor no longer needs thousands of one-cell rects or a custom draw function.

  - Origin anchoring works per axis (cell mode centers the box on the anchor cell, self mode anchors to the box itself); rotation spins around the box center; `radius` corner rounding works as before.
  - Viewport culling uses the `max(width, height)` extent and spatial-index bounding boxes account for the per-axis dimensions, so wide/tall bars are not culled while still reaching into view.
  - Static caches (`drawStaticRect`) compute their offscreen bounds from the per-axis dimensions.
  - Applies identically in all four renderers. `width`/`height` are Rect-only: Circle keeps `size` as diameter, Image keeps its aspect-fit `size` box.

- 38a5d18: Remove the dead `config.cursor` option. It has not been applied by any renderer since the modular renderer architecture refactor - the engine never touches `canvas.style.cursor`, so the option silently did nothing while the docs claimed otherwise.

  Cursor styling is fully owned by the application: set `engine.canvas.style.cursor` from the event callbacks (`onMouseDown`/`onMouseUp`/`onMouseLeave`/`onHover`). See the new "Managing the Cursor" section in the events docs for the recommended pattern - in particular, always reset the cursor in `onMouseLeave` too, because releasing the mouse button outside the canvas never fires `onMouseUp`.

  Passing `cursor` in the config is now a type error; delete the field. Runtime behavior is unchanged (it was already ignored).

- 1be475c: Text sizing: `size` now means true world-unit height, and a new `fontPx` mode renders zoom-independent labels.

  **Breaking:** text drawn with `size` renders ~3.3x larger than before. The previous implementation applied an undocumented `* 0.3` factor (`px = size * scale * 0.3`); pixel height is now exactly `size * scale`, matching the documented contract ("font size in world units"). To keep the old visual size, multiply existing `size` values by `0.3`.

  **New:** `Text.fontPx` renders text at a fixed pixel size regardless of zoom, for labels that must stay readable at any zoom level (map labels, names). Takes precedence over `size` when both are set. Viewport culling accounts for the fixed-size label's world-space extent (`fontPx / scale`).

## 0.6.0

### Minor Changes

- 79db244: Adapt scale limits to the container in responsive modes so the camera never lands outside the gesture-reachable zoom range after a resize.

  - `ICamera` gains `setScaleLimits(minScale, maxScale)`; `Camera` limits are now mutable and setting them clamps the current scale into the new range.
  - `"preserve-viewport"` rescales `minScale` with the base scale (it acts as a zoom-out factor of the configured `scale`), while `maxScale` keeps its configured px value as a zoom-in quality cap — lifted only when the base scale itself exceeds it. The wrapper no longer gets CSS `min-width`/`max-width` derived from the scale limits, so the canvas can shrink and grow with any container instead of overflowing narrow layouts.
  - `"preserve-scale"` lowers the minimum zoom limit to track the scale at which finite `bounds` fit the viewport, keeping intents like "minScale shows the whole board" valid at every container width. The limit is never raised above the current scale, and configs without finite bounds keep their limits unchanged.
  - Responsive resizes now update the viewport size before mutating the camera, so bounds clamping during a resize uses the new dimensions.
  - `"preserve-viewport"` resizes that change the scale now fire `onZoom` with the new value (matching wheel/pinch and programmatic zoom changes), so scale-dependent app logic keeps working across container resizes. The initial responsive sizing runs during engine construction before callbacks attach; read the starting value with `getScale()` after mount.

## 0.5.0

### Minor Changes

- 35f9532: Fix fixed-board centering: `gridToSize` now also returns the board `center` (`(columns-1)/2, (rows-1)/2`) to pass to the engine, and `gridAligned` snaps the initial center to the nearest aligned value instead of always flooring - half-integers for even tile counts (integer ties snap down, so a center computed as `N/2` lands on the true board center `(N-1)/2`), and integers for odd tile counts (previously not snapped at all). Non-integer tile counts are left untouched. This makes a `gridToSize` board of cells `0..N-1` exactly fill the viewport.

## 0.4.0

### Minor Changes

- 2068dac: Catch-up release: everything merged since 0.3.0.

  **Features**

  - Spritesheet & animation support: `ImageItem.sprite` (`SpriteRect`), `SpriteSheet` frame calculator (margin/spacing, `frame`/`frameByIndex`/`framesInRow`), and `SpriteAnimator` rAF loop that only re-renders on frame change (#107)
  - Zoom anchor modes for `eventHandlers.zoom` ("pointer" / "center") (#104)
  - Engine and renderer interfaces (`IRenderer`, `IDrawAPI`, `IImageLoader`) are now generic over mount/image types, enabling non-DOM renderers (server, React Native Skia)

  **Fixes**

  - Keep camera fixed during pinch zoom in "center" anchor mode (#105)
  - Fire `onZoom` for programmatic zoom changes; notify `onCoordsChange` when `setBounds` moves the camera; guard pinch zoom against near-zero start distance; validate `scale` against `minScale`/`maxScale`; complete animations instantly when duration is 0 (#100)

  **Breaking notes** (0.x minor)

  - The unused optional `renderer` property was removed from the config type — remove it from your config object if you passed it
  - `Config.get()` now returns a frozen snapshot — mutate config via the engine API instead of mutating the returned object (#100)

All notable changes to `@canvas-tile-engine/core` will be documented in this file.

## [0.3.0] - 2026-01-08

- Add @canvas-tile-engine/renderer-canvas package with Canvas2D implementation ([#59](https://github.com/enesyukselx/canvas-tile-engine/pull/59))
- Refactor core package to be DOM-agnostic with IRenderer interface
- Renderer now injected via constructor (dependency injection pattern)
- Update React package to accept renderer as prop
- Update docs, examples, and CI workflows for new architecture

## [0.2.0] - 2026-01-02

- fix(core): prevent accidental click after pinch-to-zoom
- feat(core): add config and runtime validation (#55)
- feat(core): add rotation support to drawText (#54)
- feat(core): refactor drawText API for consistency (#52)
- fix(core): set wrapper height for preserve-scale responsive mode (#49)
- fix(core): add touch tap support for click events (#48)

## [0.1.0] - 2025-12-27

- fix(core): correct gridAligned calculation for odd/even tile counts (#47)
- feat: add responsive mode with preserve-scale and preserve-viewport options (#46)
- feat: add gridToSize utility for grid-based configuration (#32)
- feat: add setScale method to public API (#45)
- fix(core): clamp static cache source rect to prevent mobile renderig issues (#34)
- fix(core): add touch event support for mouse callbacks (#33)

## [0.0.4] - 2025-12-24

- fix: improve lineWidth rendering consistency across browsers

## [0.0.3] - 2025-12-21

- feat: unify mouse event callback structures by @enesyukselx in https://github.com/enesyukselx/canvas-tile-engine/pull/24
- feat: add onRightClick callback for right-click events by @enesyukselx in https://github.com/enesyukselx/canvas-tile-engine/pull/30
- fix: ensure initial canvas top/left are set to 0 by @enesyukselx in https://github.com/enesyukselx/canvas-tile-engine/pull/25
- feat: add gridAligned config option for pixel-perfect grid alignment by @enesyukselx in https://github.com/enesyukselx/canvas-tile-engine/pull/28
- feat: add getVisibleBounds() to get visible viewport coordinates by @enesyukselx in https://github.com/enesyukselx/canvas-tile-engine/pull/29

## [0.0.2] - 2025-12-18

### Added

- **onZoom** callback for zoom level changes

## [0.0.1] - 2024-12-18

### Added

- **Camera System** - Pan, zoom, drag with smooth animations
- **Coordinate System** - Grid-based world coordinates with automatic transformations
- **Layer-based Rendering**
  - `drawRect` - Rectangles with rotation and border-radius
  - `drawCircle` - Circles sized in world units
  - `drawImage` - Images with rotation support
  - `drawLine` - Line segments
  - `drawPath` - Polylines
  - `drawText` - Text at world positions
  - `drawGridLines` - Grid overlay
- **Performance Optimizations**
  - Spatial indexing with R-Tree (rbush) for 10k+ items
  - Viewport culling - skip off-screen work
  - Static cache (`drawStaticRect`, `drawStaticImage`, `drawStaticCircle`)
- **Event Handling** - click, hover, drag, zoom, resize
- **Animation Controller** - `goCoords()` with smooth transitions
- **Bounds System** - Restrict camera movement
- **Debug HUD** - Coordinate overlay, FPS counter, viewport info
- **ImageLoader** - Async image loading with caching
