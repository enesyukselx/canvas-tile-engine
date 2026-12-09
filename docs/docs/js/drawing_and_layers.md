---
sidebar_position: 2
---

# Drawing & Layers

The engine provides a layered rendering system where you can draw shapes, text, images, and custom content. All drawing operations use **world coordinates**, and the engine handles the scaling and positioning automatically.

The six dynamic primitives also accept an `ItemCollection` for keyed insertions, updates, and removals with automatic repaint and current hit testing. See [Live Item Collections](./item_collections.md). `DrawItems<T>` means a single `T`, a `T[]`, or a read-only collection source.

:::tip Type Safety
All drawing types are exported from the package. See [Types Reference](/docs/introduction/types) for complete type definitions.

```typescript
import {
    Rect,
    Circle,
    Text,
    Path,
    ImageItem,
    Coords,
} from "@canvas-tile-engine/core";
```

:::

## Layer System

Layers control the Z-order of your content. Lower numbers draw first (background), higher numbers draw last (foreground).

| Layer | Typical Usage                  |
| :---- | :----------------------------- |
| `0`   | Background / Terrain           |
| `1`   | Grid lines / Floor decorations |
| `2`   | Objects / Units / Buildings    |
| `3`   | UI Markers / Overlays          |

:::tip
You can use any number for a layer. They are sorted automatically at render time.
:::

## Shapes

### `drawRect` & `drawCircle`

Draw basic geometric shapes. You can pass a single object or an array of objects for batch rendering.

```typescript
drawRect(items: DrawItems<Rect>, layer?: number, options?: DrawOptions): DrawHandle
drawCircle(items: DrawItems<Circle>, layer?: number, options?: DrawOptions): DrawHandle
```

Every draw method accepts an optional `options` object as its last parameter. Its single field, `id`, gives the registration a stable identity: calling a draw method again with the same `id` **replaces** the previous registration instead of accumulating alongside it. See [Replacing with a registration id](#replacing-with-a-registration-id-optionsid).

**Rect / Circle Properties:**

| Property | Type                 | Default                            | Description                                                                                                                                             |
| :------- | :------------------- | :--------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `x`, `y` | `number`             | **Required**                       | World coordinates of the center/origin.                                                                                                                 |
| `size`   | `number`             | `1`                                | Size in grid units (width/diameter).                                                                                                                    |
| `sizePx` | `number`             | -                                  | Fixed size in screen pixels for both axes, independent of zoom (`drawRect` and `drawCircle`; on a circle it is the diameter). Wins over `size`/`width`/`height`. Ignored by the static variants. |
| `widthPx` | `number`            | -                                  | Fixed width in screen pixels (only for `drawRect`). Wins over `sizePx` and `width`. Ignored by `drawStaticRect`.                                        |
| `heightPx` | `number`           | -                                  | Fixed height in screen pixels (only for `drawRect`). Wins over `sizePx` and `height`. Ignored by `drawStaticRect`.                                      |
| `style`  | `object`             | `{}`                               | Styling options (see below).                                                                                                                            |
| `origin` | `object`             | `{ mode: "cell", x: 0.5, y: 0.5 }` | Anchor point.                                                                                                                                           |
| `width`  | `number`             | `size`                             | Width in world units (only for `drawRect`). Combine with `height` for non-square rectangles: bars, cards, zone floors.                                  |
| `height` | `number`             | `size`                             | Height in world units (only for `drawRect`).                                                                                                            |
| `rotate` | `number`             | `0`                                | Rotation angle in degrees (only for `drawRect`).                                                                                                        |
| `radius` | `number \| number[]` | -                                  | Border radius in world units (scales with zoom). Single value for all corners, or `[topLeft, topRight, bottomRight, bottomLeft]` (only for `drawRect`). |
| `data`   | `TData`              | -                                  | Arbitrary app data. Never read by the engine; returned on `hitTest` results as `hit.item.data` to identify what was hit.                                |

Rounded rectangle radii apply to both the fill and border, including dashed and rotated WebGL borders. Arrays of one, two, or three radii expand like CSS border radii. If adjacent corners exceed their shared edge, all radii shrink by the same factor. Horizontal pairs use the width and vertical pairs use the height: `[20, 20, 0, 0]` screen-pixel radii fit a 100 x 20 rectangle unchanged.

As with Canvas2D `roundRect`, WebGL rejects negative radii and arrays outside one to four entries with `RangeError` when rendering; non-finite radii produce no geometry.

Sizes must be zero or positive. A negative or `NaN` `size`, `width`, `height`, `sizePx`, `widthPx` or `heightPx` empties the whole item: it paints nothing (no fill, no border) and never hits, on every renderer. For a bar that grows down or to the left, keep the extent positive and move the anchor with `origin` instead: `{ mode: "self", x: 0.5, y: 0 }` hangs the bar below its point, `y: 1` stands it on top. A zero side is valid: a rect with a border and zero height strokes as a line.

Positions must be finite. An item whose `x` or `y` is `NaN` or infinite paints nothing and never hits, on every renderer, and the rest of its draw call (a static cache included) is unaffected. The same holds for every draw kind: images and text, a line with such an endpoint, and a `points` path with such a vertex.

**Style Options:**

- `fillStyle`: Fill color (e.g., `"#ff0000"`, `"rgba(0,0,0,0.5)"`), or a gradient — see [Gradient Fills](#gradient-fills)
- `strokeStyle`: Border color
- `lineWidth`: Border width in world units; scales with zoom like the shape
- `lineWidthPx`: Border width in screen pixels, independent of zoom; wins over `lineWidth`
- `lineDash`: Border dash pattern in world units; dashes scale with zoom. Canvas2D `setLineDash` semantics; omit for a solid border
- `lineDashPx`: Border dash pattern in screen pixels, independent of zoom; wins over `lineDash`

```typescript
// Draw a blue square on layer 1
engine.drawRect(
    {
        x: 5,
        y: 5,
        size: 1,
        style: { fillStyle: "#0077be" },
    },
    1,
);

// Draw a 4x2 zone floor (anchored on its center cell)
engine.drawRect(
    {
        x: 5,
        y: 8,
        width: 4,
        height: 2,
        style: { fillStyle: "rgba(34, 197, 94, 0.3)", strokeStyle: "#166534" },
    },
    1,
);

// Draw a rotated rectangle (45 degrees)
engine.drawRect(
    {
        x: 8,
        y: 5,
        size: 1,
        rotate: 45, // 45 degrees
        style: { fillStyle: "#ff6b6b" },
    },
    1,
);

// Draw a rounded rectangle
engine.drawRect(
    {
        x: 10,
        y: 5,
        size: 1,
        radius: 0.15, // world units: corners stay proportional at every zoom
        style: { fillStyle: "#2ecc71" },
    },
    1,
);

// Draw with different corner radii [topLeft, topRight, bottomRight, bottomLeft]
engine.drawRect(
    {
        x: 12,
        y: 5,
        size: 1,
        radius: [0.2, 0, 0.2, 0], // Diagonal rounded corners
        style: { fillStyle: "#9b59b6" },
    },
    1,
);

// Dashed selection outline (screen-pixel dashes stay crisp at every zoom)
engine.drawRect(
    {
        x: 14,
        y: 5,
        size: 1,
        style: { strokeStyle: "#f59e0b", lineWidthPx: 2, lineDashPx: [6, 4] },
    },
    1,
);

// Draw a red circle on layer 2
engine.drawCircle(
    {
        x: 6,
        y: 5,
        size: 0.8,
        style: { fillStyle: "#e63946" },
    },
    2,
);

// Batch drawing (Array)
engine.drawRect(
    [
        { x: 10, y: 10 },
        { x: 12, y: 10 },
        { x: 14, y: 10 },
    ],
    1,
);
```

### Gradient Fills

`fillStyle` takes a linear gradient as well as a color string, on shapes (`drawRect`, `drawCircle`) and on path fills.

```ts
const ramp = {
    type: "linear",
    from: { x: 0, y: 0 },
    to: { x: 0, y: 1 },
    stops: [
        { offset: 0, color: "#f97316" },
        { offset: 1, color: "#22d3ee" },
    ],
} as const;

engine.drawRect({ x: 2, y: 2, width: 4, height: 3, style: { fillStyle: ramp } }, 1);
```

| Field | Meaning |
| :-- | :-- |
| `from`, `to` | The axis the ramp runs along. A zero-length axis (`from` and `to` on the same point) paints nothing, as in Canvas2D. |
| `stops` | `{ offset, color }` pairs. Offsets are clamped to `0..1` and sorted; two stops at one offset make a hard break. An empty list paints nothing, a single stop paints flat. |
| `units` | `"box"` (default) reads `from`/`to` as fractions of the item's own drawn box (for a path, its conservative box; see below). `"world"` reads them as world coordinates. |

Box units make one gradient object reusable: `{ from: { x: 0, y: 0 }, to: { x: 0, y: 1 } }` means "top to bottom" for every item that uses it, whatever its size, position or rotation — a rotated shape's ramp turns with the shape. World units place the axis in the scene instead, so neighbouring items each show their own slice of a single ramp, and it moves and scales with the camera.

On a path, the box is a conservative one: it spans every vertex and control point, plus the full circle of each arc. That is exact for a polyline, but curves and partial arcs (pie slices, gauges, smoothed area charts) can sit well inside it, so only part of the ramp shows on them. Use `units: "world"` when the ramp has to line up with the drawn shape exactly.

Strokes and text stay color strings. A stroke has no box to normalize an axis against, and "along the stroke" and "across the stroke" are equally fair readings of one axis, so the ambiguity is left out of the API rather than answered differently by each renderer.

:::note
The `drawStatic*` variants accept gradients too, but their cache is recorded at one scale, so a `"world"` axis is baked at the scale the cache was built with.
:::

## Lines & Paths

### `drawLine`

Draw a straight line between two points. Supports single object or array of objects.

```typescript
drawLine(items: DrawItems<Line>, style?: LineStyle, layer?: number, options?: DrawOptions): DrawHandle
```

**Line Properties:**

| Property | Type        | Description                                                                                                   |
| :------- | :---------- | :------------------------------------------------------------------------------------------------------------ |
| `from`   | `{ x, y }`  | Start coordinates.                                                                                            |
| `to`     | `{ x, y }`  | End coordinates.                                                                                              |
| `style`  | `LineStyle` | Per-item override of the call-level style — mixed-style batches in one call. May change the width (see below). |
| `data`   | `TData`     | Arbitrary app data; carried through to `hitTest` results.                                                     |

```typescript
// Single line
engine.drawLine(
    { from: { x: 0, y: 0 }, to: { x: 10, y: 10 } },
    { strokeStyle: "#fb8500", lineWidthPx: 3 },
    1,
);

// Multiple lines sharing the call-level style
engine.drawLine(
    [
        { from: { x: 0, y: 0 }, to: { x: 5, y: 5 } },
        { from: { x: 5, y: 0 }, to: { x: 0, y: 5 } },
    ],
    { strokeStyle: "red", lineWidthPx: 2 },
    1,
);

// Mixed styles in one call: item style overrides the call-level default
engine.drawLine(
    [
        { from: { x: 0, y: 0 }, to: { x: 8, y: 0 } }, // call-level style
        { from: { x: 0, y: 1 }, to: { x: 8, y: 1 }, style: { strokeStyle: "#f59e0b", lineWidthPx: 4 } },
        { from: { x: 0, y: 2 }, to: { x: 8, y: 2 }, style: { lineDashPx: [6, 3] } },
    ],
    { strokeStyle: "#94a3b8", lineWidthPx: 1 },
    1,
);
```

**`LineStyle`** (used by `drawLine`):

| Property      | Unit  | Description                                                             |
| :------------ | :---- | :---------------------------------------------------------------------- |
| `strokeStyle` | -     | Line color.                                                             |
| `lineWidth`   | world | Thickness scales with zoom (a road/river that belongs to the world).    |
| `lineWidthPx` | px    | Zoom-independent thickness (cartographic lines); wins over `lineWidth`. |
| `lineDash`    | world | Dash pattern anchored to the world; dashes scale with zoom.             |
| `lineDashPx`  | px    | Zoom-independent dash pattern; wins over `lineDash`.                    |

Dash patterns follow Canvas2D `setLineDash` semantics (odd-length patterns repeat).

An item's `style` overrides the call-level style unit pair by unit pair: an item that sets either width field (or either dash field) replaces that whole pair, so an item's world-unit `lineWidth` is never shadowed by the call-level `lineWidthPx`. Because item styles are read at registration time (unlike `styleOf` decorations), they may change the stroke width — hit testing follows the item's own width.

Lines participate in hit testing: a click/tap within half the stroke width of a segment hits it (with a minimum tap width for hairlines). An optional `data` field on each line carries through to hit results. Both endpoints must be finite: a line with a `NaN` or infinite coordinate paints nothing and never hits.

### `drawPath`

Draw free-form paths: open polylines, closed outlines, and filled shapes. Each `PathItem` owns its geometry and style.

```typescript
drawPath(items: DrawItems<PathItem>, layer?: number, options?: DrawOptions): DrawHandle
```

**`PathItem` properties:**

| Property   | Type                      | Default     | Description                                                                                 |
| :--------- | :------------------------ | :---------- | :------------------------------------------------------------------------------------------ |
| `commands` | `PathCommand[]`           | -           | Free-form Canvas2D-style command list (below). Wins over `points` when both are set.        |
| `points`   | `Coords[]`                | -           | Polyline vertices in world units. One of `commands`/`points` is required.                   |
| `closed`   | `boolean`                 | `false`     | Join the last point back to the first (`points` form only — use a `closePath` command otherwise). |
| `fillRule` | `"nonzero" \| "evenodd"`  | `"nonzero"` | Canvas2D fill rule; the difference shows on self-intersecting outlines.                     |
| `style`    | `PathStyle`               | -           | Per-item styling (below).                                                                   |
| `data`     | `TData`                   | -           | App data carried through to hit results; never read by the engine.                          |

**`PathStyle`** extends the `LineStyle` fields above with:

| Property         | Unit  | Description                                                                             |
| :--------------- | :---- | :-------------------------------------------------------------------------------------- |
| `fillStyle`      | -     | Fill color. Setting it makes the path a filled shape (the outline closes implicitly for filling, like Canvas2D `fill()`). |
| `cornerRadius`   | world | Rounds every corner with a tangent arc; scales with zoom.                               |
| `cornerRadiusPx` | px    | Zoom-independent corner rounding; wins over `cornerRadius`.                             |

```typescript
// A ferry route: 3px dashed line at every zoom level
engine.drawPath(
    { points: ferryPoints, style: { strokeStyle: "#0ea5e9", lineWidthPx: 3, lineDashPx: [8, 4] } },
    1,
);

// A filled zone with a rounded outline, identifiable in hit results
engine.drawPath(
    {
        points: [
            { x: 0, y: 0 },
            { x: 4, y: 0 },
            { x: 4, y: 3 },
            { x: 0, y: 3 },
        ],
        closed: true,
        style: { fillStyle: "#22c55e55", strokeStyle: "#166534", lineWidthPx: 2, cornerRadius: 0.5 },
        data: { id: "zone-a" },
    },
    1,
);

// Multiple items, each with its own style
engine.drawPath(
    [
        { points: routeA, style: { strokeStyle: "#219ebc", lineWidthPx: 2 } },
        { points: routeB, style: { strokeStyle: "green", lineWidthPx: 1 } },
    ],
    1,
);
```

#### Free-form commands: curves, arcs, and holes

`commands` mirrors the Canvas2D path API. Coordinates and radii are world units; angles are **degrees** (like `rotate`).

```typescript
type PathCommand =
    | { type: "moveTo"; x: number; y: number }
    | { type: "lineTo"; x: number; y: number }
    | { type: "arc"; x: number; y: number; radius: number; startAngle: number; endAngle: number; ccw?: boolean }
    | { type: "quadraticCurveTo"; cpx: number; cpy: number; x: number; y: number }
    | { type: "bezierCurveTo"; cp1x: number; cp1y: number; cp2x: number; cp2y: number; x: number; y: number }
    | { type: "closePath" };
```

Every number must be finite, and an arc's `radius` must be zero or positive. A path whose commands break either rule paints nothing and never hits, on every renderer, including items added later through an `ItemCollection` and commands edited in place. Canvas2D's own `arc()` would throw on a negative radius and abort the frame.

Each `moveTo` starts a new subpath, so one item can be an outline plus holes. Under `"evenodd"` any overlapping subpath punches a hole; under `"nonzero"` (default) a hole must wind in the opposite direction of its outer ring — exactly Canvas2D `fill()` semantics, on every renderer.

```typescript
// A curved metro line
engine.drawPath({
    commands: [
        { type: "moveTo", x: 0, y: 10 },
        { type: "lineTo", x: 6, y: 10 },
        { type: "quadraticCurveTo", cpx: 10, cpy: 10, x: 10, y: 6 },
        { type: "lineTo", x: 10, y: 0 },
    ],
    style: { strokeStyle: "#e11d48", lineWidthPx: 4 },
});

// A plaza with a hole (fountain): outer ring CW, inner ring CCW
engine.drawPath({
    commands: [
        { type: "moveTo", x: 0, y: 0 },
        { type: "lineTo", x: 10, y: 0 },
        { type: "lineTo", x: 10, y: 10 },
        { type: "lineTo", x: 0, y: 10 },
        { type: "closePath" },
        { type: "arc", x: 5, y: 5, radius: 2, startAngle: 0, endAngle: 360, ccw: true },
    ],
    style: { fillStyle: "#94a3b833" },
    data: { id: "plaza" },
});
```

Hit testing follows the same geometry: the hole is not clickable, curves hit on the actual curve (not the chord). `cornerRadius` applies to the `points` form only — with `commands`, draw arcs explicitly.

Paths participate in hit testing: filled paths hit on their interior (under the item's `fillRule`), unfilled paths hit on the stroke itself — within half the stroke width, with a minimum tap width so hairlines stay tappable.

Every `points` vertex must be finite: one `NaN` or infinite vertex makes the whole path paint nothing and never hit, rather than just dropping the bad vertex.

Dash patterns flow continuously around corners, including rounded ones.



### `drawGridLines`

Draw grid lines at specified intervals. This is useful for creating grid overlays on your map.

`cellSize` must be a positive finite number; fractional intervals are supported. Zero, negative values, `NaN`, and infinities throw a `RangeError` immediately, before registering a draw or replacing an existing `id`. Direct renderer `IDrawAPI.drawGridLines` calls enforce the same requirement.

When you zoom out far enough that lines would be less than 2px apart on screen, the grid draws only every 2nd, 4th, 8th, ... line, so the line count stays bounded and the remaining lines still sit on multiples of `cellSize`.

```typescript
drawGridLines(cellSize: number, lineWidth?: number, strokeStyle?: string, layer?: number, options?: DrawOptions): DrawHandle
```

| Parameter     | Type          | Default   | Description                                       |
| :------------ | :------------ | :-------- | :------------------------------------------------ |
| `cellSize`    | `number`      | -         | Size of each grid cell in world units.            |
| `lineWidth`   | `number`      | `1`       | Width of grid lines in pixels.                    |
| `strokeStyle` | `string`      | `"black"` | Color of the grid lines.                          |
| `layer`       | `number`      | `0`       | Rendering layer.                                  |
| `options`     | `DrawOptions` | -         | Optional `id` for replace-on-re-register.         |

```typescript
// Draw a basic grid with 1-unit cells
engine.drawGridLines(1);

// Draw a grid with custom styling
engine.drawGridLines(5, 2, "rgba(255, 255, 255, 0.3)", 0);

// Draw multiple grids at different scales
engine.drawGridLines(1, 0.5, "rgba(0, 0, 0, 0.1)", 0); // Fine grid
engine.drawGridLines(5, 1, "rgba(0, 0, 0, 0.3)", 0); // Medium grid
engine.drawGridLines(50, 2, "rgba(0, 0, 0, 0.5)", 0); // Coarse grid
```

## Text & Images

### `drawText`

Render text at world coordinates. Supports single object or array of objects. Text size scales with zoom.

```typescript
drawText(items: DrawItems<Text>, layer?: number, options?: DrawOptions): DrawHandle
```

**Text Properties:**

| Property | Type     | Default                            | Description                                                                   |
| :------- | :------- | :--------------------------------- | :---------------------------------------------------------------------------- |
| `x`, `y` | `number` | **Required**                       | World coordinates.                                                            |
| `text`   | `string` | **Required**                       | The text content.                                                             |
| `size`   | `number` | `1`                                | Font size in world units (scales with zoom). Ignored when `fontPx` is set.    |
| `fontPx` | `number` | -                                  | Fixed font size in pixels, independent of zoom. Takes precedence over `size`. |
| `style`  | `object` | -                                  | Font styling options.                                                         |
| `rotate` | `number` | `0`                                | Rotation angle in degrees (clockwise).                                        |

**Style Options:**

- `fillStyle`: Text color (default: black, `"#000000"`, resolved separately for every item after `styleOf`)
- `fontFamily`: Font family (default: `"sans-serif"`)
- `fontWeight`: `"normal"`, `"bold"`, or `100`-`900` (default: the family's normal weight)
- `textAlign`: `"left"`, `"center"`, `"right"`
- `textBaseline`: `"top"`, `"middle"`, `"bottom"`

```typescript
// Single text
engine.drawText(
    {
        x: 5,
        y: 5,
        text: "Base Camp",
        size: 1,
        style: { fillStyle: "white", fontFamily: "Arial" },
    },
    3,
);

// Rotated text (45 degrees)
engine.drawText(
    {
        x: 8,
        y: 5,
        text: "Rotated",
        size: 1,
        rotate: 45,
        style: { fillStyle: "yellow" },
    },
    3,
);

// Fixed-size label: always 14px on screen, regardless of zoom
engine.drawText(
    {
        x: 5,
        y: 3,
        text: "Ankara",
        fontPx: 14,
        style: { fillStyle: "white" },
    },
    3,
);

// Multiple texts (batch rendering)
engine.drawText(
    [
        { x: 0, y: 0, text: "A", size: 2, style: { fillStyle: "red" } },
        { x: 1, y: 0, text: "B", size: 2, style: { fillStyle: "blue" } },
        { x: 2, y: 0, text: "C", size: 2, style: { fillStyle: "green" } },
    ],
    3,
);
```

:::tip Two sizing modes
`size` works like other draw methods - it's in world units, so `size: 1` text has a font em box of one tile and scales with zoom. Use `fontPx` instead for labels that must stay readable at any zoom level (map labels, names): the text keeps the same pixel size on screen no matter how far you zoom out.
:::

### `drawImage`

Draw an image scaled to world units. Supports single object or array of objects.

```typescript
drawImage(items: DrawItems<ImageItem>, layer?: number, options?: DrawOptions): DrawHandle
```

**ImageItem Properties:**

| Property  | Type               | Default                            | Description                                                                                                      |
| :-------- | :----------------- | :--------------------------------- | :--------------------------------------------------------------------------------------------------------------- |
| `x`, `y`  | `number`           | **Required**                       | World coordinates.                                                                                               |
| `img`     | `HTMLImageElement` | **Required**                       | The loaded image object.                                                                                         |
| `size`    | `number`           | `1`                                | Size in grid units (maintains aspect ratio).                                                                     |
| `sizePx`  | `number`           | -                                  | Fixed size in screen pixels, independent of zoom — marker-style images. Wins over `size`. Ignored by `drawStaticImage`.  |
| `flipX`   | `boolean`          | `false`                            | Mirror horizontally (a true mirror — no rotation can produce it). Combines with `rotate` and `sprite`.           |
| `flipY`   | `boolean`          | `false`                            | Mirror vertically.                                                                                               |
| `rotate`  | `number`           | `0`                                | Rotation angle in degrees (0 = no rotation, positive = clockwise).                                               |
| `origin`  | `object`           | `{ mode: "cell", x: 0.5, y: 0.5 }` | Anchor point.                                                                                                    |
| `sprite`  | `SpriteRect`       | -                                  | Source rectangle in sheet pixels — draws a sub-region of `img`. See [Spritesheet & Animation](./spritesheet.md). |
| `opacity` | `number`           | `1`                                | Opacity from 0 (transparent) to 1 (opaque). Ideal for ghost/preview placements.                                  |
| `data`    | `TData`            | -                                  | Arbitrary app data. Never read by the engine; returned on `hitTest` results as `hit.item.data`.                  |

As with shapes, `size` and `sizePx` must be zero or positive and `x`/`y` finite: a negative or `NaN` size, or a `NaN` or infinite position, paints nothing and never hits. A negative size does not mirror the image; use `flipX`/`flipY` for that.

```typescript
// Single image
const img = await engine.images.load("/assets/tree.png");
engine.drawImage({ x: 2, y: 3, size: 1.5, img }, 2);

// Rotated image (90 degrees clockwise)
const arrow = await engine.images.load("/assets/arrow.png");
engine.drawImage({ x: 5, y: 3, size: 1, img: arrow, rotate: 90 }, 2);

// Ghost preview: semi-transparent placement indicator
engine.drawImage({ x: 7, y: 3, size: 1.5, img, opacity: 0.5 }, 3);

// Marker: always 24px on screen, regardless of zoom
engine.drawImage({ x: 9, y: 3, sizePx: 24, img }, 3);

// Mirrored sprite: one right-facing image serves both directions
engine.drawImage({ x: 11, y: 3, size: 1, img, flipX: true }, 2);

// Multiple images
engine.drawImage(
    [
        { x: 0, y: 0, size: 1, img: treeImg },
        { x: 2, y: 0, size: 1, img: treeImg },
        { x: 4, y: 0, size: 1, img: treeImg },
    ],
    2,
);
```

#### Pixel Art and Your Own Bitmaps

By default an image drawn larger than its pixels is smoothed, which blurs pixel art and retro tiles. Set `imageSmoothing: false` in the config to keep every source pixel a hard-edged square at any zoom, like CSS `image-rendering: pixelated`. It applies to every image the engine draws, in every renderer. With `RendererCanvas`, `drawStaticRect` and `drawStaticCircle` are scaled the same way while zoomed, so round shapes get stepped edges.

```typescript
const engine = new CanvasTileEngine(wrapper, { scale: 16, size, imageSmoothing: false }, renderer);
```

On the web, `img` can also be a canvas, an `OffscreenCanvas` or an `ImageBitmap`, so you can paint pixels yourself and draw them as one image. This is the way to hold a large pixel canvas: one bitmap instead of one rectangle per pixel.

```typescript
// A 64 x 64 sprite kept as one bitmap, shown on cells 0..63
const bitmap = document.createElement("canvas");
bitmap.width = 64;
bitmap.height = 64;
const pixels = bitmap.getContext("2d")!;

engine.drawImage({ x: 31.5, y: 31.5, size: 64, img: bitmap }, 1);

// Paint a pixel, then render
pixels.fillStyle = "#ef4444";
pixels.fillRect(10, 4, 1, 1);
// With RendererWebGL, also: renderer.invalidateTexture(bitmap);
engine.render();
```

`RendererCanvas` reads the bitmap on every frame. `RendererWebGL` keeps a texture, so call `renderer.invalidateTexture(bitmap)` after changing its pixels. `drawStaticImage` copies the pixels once, so use `drawImage` for a bitmap you edit.

### Clipping a Registration

Every draw method takes a `clip` in its options: a world rectangle the registration is confined to. Nothing it draws paints outside, and nothing outside it hit-tests.

```ts
const plotArea = { minX: -0.5, maxX: 39.5, minY: -0.5, maxY: 19.5 }; // cells 0..39 x 0..19

engine.drawRect(bars, 1, { clip: plotArea });
engine.drawLine(series, { strokeStyle: "#22d3ee" }, 1, { clip: plotArea });
```

The rectangle is world (item) space, so it pans and zooms with the rest of the scene. That is what a chart's plot area wants: axes and labels drawn outside the clip stay put relative to the data, and panning cannot smear the series over them.

Item space is the space `fitBounds` and `itemsBounds` use: integers are cell centers, so cells `0..N-1` span `-0.5..N-0.5`. It is not the raw pointer space that `hitTest` and `hitTestRect` take, which is half a cell off. To build a clip from pointer input, subtract 0.5 from each `coords.raw` value.

| | |
| :-- | :-- |
| Applies to | Every draw kind, including grid lines, the `drawStatic*` variants and `addDrawFunction`. |
| Hit testing | Follows the clip. A point outside it cannot hit, and a marquee is narrowed to the overlap, so a selection half inside the clip cannot reach what is cut away. `padding` does not widen a clip — it grows an item's own tap target, and a target that is not drawn has nothing to grow. |
| Corners | Any order, as with `hitTestRect`: an axis given max-first is swapped. Every edge must be finite; `NaN` or `Infinity` throws a [`ConfigValidationError`](../introduction/config.md#validation-errors). |
| Shape | Axis-aligned rectangles only. An arbitrary shape would need the stencil buffer on WebGL, where path fills already live. |

## Advanced

### Custom Drawing (`addDrawFunction`)

For maximum flexibility, you can register a custom drawing function that gets direct access to the rendering context.

```typescript
engine.addDrawFunction((ctx, coords, config, transform) => {
    // ctx = Rendering context (type depends on renderer)
    // coords = Top-left world coordinate of the view
    // config = Current engine configuration
    // transform = Coordinate helpers (see below)

    // Cast to the appropriate context type for your renderer
    const context = ctx as CanvasRenderingContext2D;

    context.fillStyle = "purple";
    context.fillRect(100, 100, 50, 50); // Draw in screen pixels

    // Or draw at a world position without doing the pixel math yourself:
    const p = transform.worldToScreen(5, 3); // pixel at the center of cell (5, 3)
    context.fillRect(p.x - 5, p.y - 5, 10, 10);
}, 4);
```

**`transform` helpers:** `worldToScreen(x, y)` takes item-space world coordinates (integers are cell centers, the same space item `x`/`y` use) and returns the canvas pixel position. `screenToWorld(x, y)` converts a pixel position back to raw (corner-space) world coordinates — the same space event payloads report as `coords.raw`. Prefer these over hand-rolling `(world - topLeft) * scale`, which silently misses the half-cell offset.

:::tip Rule of thumb
Everything you pass to `ctx` is pixels. `worldToScreen` is for drawing (world in, pixels out); `screenToWorld` is for querying (pixels in, world out — feed it to `Math.floor` or `hitTest`, never back into `ctx`).
:::

:::tip
`addDrawFunction()` also returns a draw handle and accepts `options.id` as its last parameter. You can remove the registered callback later via `engine.removeDrawHandle(handle)`, or re-register with the same `id` to replace it (see "Clearing Layers").
:::

### Renderer Hook (`onDraw`)

The `onDraw` callback runs **after** all layers have been drawn but **before** the debug overlays. It is useful for post-processing effects or drawing UI elements that should always be on top of the map content.

`onDraw` uses the same callback signature as `addDrawFunction`:

```typescript
engine.onDraw = (ctx, coords, config, transform) => {
    // ctx = Rendering context (type depends on renderer)
    // coords = Top-left world coordinate of the view
    // config = Live engine configuration (current scale and size)
    // transform = { worldToScreen, screenToWorld } coordinate helpers

    // Cast to the appropriate context type for your renderer
    const context = ctx as CanvasRenderingContext2D;

    // Draw a border around the entire canvas
    context.strokeStyle = "red";
    context.lineWidth = 5;
    context.strokeRect(0, 0, config.size.width, config.size.height);
};
```

### Origin & Anchoring

The `origin` property controls how shapes and images are positioned relative to their `x, y` coordinates.

- **`mode: "cell"` (Default)**: Anchors relative to the grid cell. `x: 0.5, y: 0.5` centers the object in the cell.
- **`mode: "self"`**: Anchors relative to the object's own size. `x: 0.5, y: 0.5` centers the object on the coordinate.

### Performance (Culling)

The engine automatically skips drawing objects that are outside the current viewport (plus a small buffer). You can safely pass thousands of objects to the draw methods; only the visible ones will be rendered.

## Static Caching (Pre-rendered Content)

For large static datasets (e.g., mini-maps with 100k+ items), the engine provides pre-rendering methods that cache content to an offscreen canvas. This dramatically improves performance when all items need to be visible at once.

### When to Use Static Caching

| Scenario                       | Use Static? | Why                                      |
| :----------------------------- | :---------- | :--------------------------------------- |
| Mini-map with 100k items       | ✅ Yes      | All items visible, static content        |
| Main map with 100k items       | ❌ No       | Only viewport visible, culling is enough |
| Overview map (fixed zoom)      | ✅ Yes      | Static zoom, all items visible           |
| Dynamic content (units moving) | ❌ No       | Content changes frequently               |

### `drawStaticRect`

Pre-renders rectangles to an offscreen canvas. Ideal for mini-maps. Supports `rotate` property for rotated rectangles and `radius` property for rounded corners.

```typescript
const miniMapItems = items.map((item) => ({
    x: item.x,
    y: item.y,
    size: 0.9,
    style: { fillStyle: item.color },
    rotate: item.rotation, // Optional rotation in degrees
    radius: 0.1, // Optional rounded corners
}));

// "minimap-items" is a unique cache key
miniMap.drawStaticRect(miniMapItems, "minimap-items", 1);
```

### `drawStaticCircle`

Pre-renders circles to an offscreen canvas.

```typescript
const markers = items.map((item) => ({
    x: item.x,
    y: item.y,
    size: 0.5,
    style: { fillStyle: item.color },
}));

miniMap.drawStaticCircle(markers, "minimap-markers", 2);
```

### `drawStaticImage`

Pre-renders images to an offscreen canvas. Useful for static terrain or decorations with fixed zoom. Supports `rotate` property for rotated images.

```typescript
const terrainTiles = tiles.map((tile) => ({
    x: tile.x,
    y: tile.y,
    size: 1,
    img: tileImages[tile.type],
    rotate: tile.rotation, // Optional rotation in degrees
}));

engine.drawStaticImage(terrainTiles, "terrain-cache", 0);
```

### `clearStaticCache`

Releases pre-rendered caches. It does not re-render anything: a registered static layer keeps drawing the bitmap it was given. To show changed content, call the static draw method again with the same key (see [Cache Keys](#cache-keys)).

```typescript
// Clear a specific cache
engine.clearStaticCache("minimap-items");

// Clear all static caches
engine.clearStaticCache();
```

### Cache Keys

The cache key (second parameter) identifies each pre-rendered cache **and** acts as the registration id: calling a static draw method again with the same key replaces the previous registration and invalidates its cache, so the new items are pre-rendered from scratch. Different keys create independent caches.

```typescript
// These use separate caches
engine.drawStaticRect(villages, "villages", 1);
engine.drawStaticRect(cities, "cities", 1);

// Same key -> replaces the "villages" registration and rebuilds its cache
engine.drawStaticRect(updatedVillages, "villages", 1);
```

Removing a static registration (`removeDrawHandle`, `clearLayer`, `clearAll`) also drops its offscreen cache, so a later registration under the same key always renders fresh content.

:::warning Memory Usage
Each static cache creates an offscreen canvas sized to fit all items. For 100k items spread across a large world, this can consume significant memory. Use static caching only when the performance benefit justifies it.
:::

### How It Works

1. **Registration**: When the static draw method is called, all items are drawn to an offscreen canvas (OffscreenCanvas or HTMLCanvasElement) at the current camera scale
2. **Every render**: Only the visible portion is copied (blitted) to the main canvas
3. **Zoom changes**: The cache is not re-rendered. The bitmap from registration is scaled with the camera, so it softens when you zoom in past the registration scale. Call the static draw method again with the same key to re-render it at the current scale

### When to Use

The performance benefit becomes most noticeable during **dragging**. Each drag movement triggers a re-render, and without static caching, this means redrawing all visible items on every frame—causing noticeable lag when you have tens of thousands of items.

With static caching, dragging remains smooth because only a **single `drawImage` call** copies the pre-rendered content during each frame.

**We recommend using static caching when:**

- You have 50k–100k+ items visible at once (e.g., mini-maps, overview maps)
- Dragging/panning is enabled on that canvas

If your canvas doesn't support drag interactions, or only a small portion of items are visible at a time, the regular `drawRect`/`drawCircle`/`drawImage` methods with automatic culling are sufficient.

:::tip
Static caching is most effective when:

- Zoom level is fixed (like a mini-map)
- Content doesn't change frequently
- All or most items are visible at once

For scrollable maps where only a small portion is visible, the regular `drawRect`/`drawCircle`/`drawImage` methods with automatic culling are more efficient.
:::

### Example: Mini-map with 100k Items

```typescript
// Mini-map uses static caching (all 100k items visible)
const miniMapRects = allItems.map((item) => ({
    x: item.x,
    y: item.y,
    size: 0.9,
    style: { fillStyle: item.color },
}));
miniMap.drawStaticRect(miniMapRects, "minimap-items", 1);

// When items change, re-register under the same key: the previous
// registration is replaced and its cache rebuilt automatically
function updateMiniMap() {
    miniMap.drawStaticRect(updatedItems, "minimap-items", 1);
    miniMap.render();
}
```

## Clearing Layers

When your scene's **geometry** changes (objects get added, removed, or moved), the previous registration has to go away before you redraw. Without that, draw calls accumulate on top of existing ones — every frame pays for every stale registration, and `hitTest` starts returning duplicates. There are three tools, from most to least targeted: a registration `id` (replace automatically), a `DrawHandle` (remove one call), and `clearLayer`/`clearAll` (remove in bulk). When only the **appearance** changes (selection, hover), nothing needs to be cleared at all — see [Styling by State](#styling-by-state-optionsstyleof).

### Replacing with a Registration Id (`options.id`)

Every draw method accepts an optional `id` as its last parameter. Re-registering with the same id atomically replaces the previous registration — the old draw callback and its hit-test entries are removed before the new one is added. This makes redraw code idempotent: calling it N times is always correct, with no handle bookkeeping.

```typescript
function redraw() {
    engine.drawRect(
        seats.map((s) => ({
            x: s.x,
            y: s.y,
            size: 0.9,
            style: { fillStyle: s.selected ? "blue" : "green" },
        })),
        1,
        { id: "seats" }, // same id -> replaces the previous "seats" registration
    );
    engine.render();
}
```

Ids share a single namespace across draw kinds and layers: registering `drawCircle(..., { id: "marker" })` after `drawRect(..., { id: "marker" })` replaces the rect, and reusing an id on another layer moves the registration there. Static draw methods don't take an `id` — their `cacheKey` plays the same role (see [Cache Keys](#cache-keys)).

:::note
Within a layer, a replaced registration re-enters at the end of the draw order. If you rely on registration order between draw calls sharing a layer, give them separate layers instead.
:::

### Styling by State (`options.styleOf`)

Re-registering is the right tool when **geometry** changes (items added, removed, or moved). When only the **appearance** changes — selection, hover, a highlight filter — re-registering makes the engine rebuild its spatial index and hit-test entries for items whose positions never moved. At 50k+ items that is real per-click cost.

`styleOf` removes it. The dynamic draw methods (`drawRect`, `drawCircle`, `drawText`, `drawLine`, `drawPath`) accept a `styleOf` callback that runs per item on every frame, at paint time. The fields it returns overlay the item's own `style` for that frame; returning `undefined` leaves the item untouched:

```typescript
const selected = new Set<number>();

engine.drawRect(seats, 1, {
    id: "seats",
    styleOf: (seat) => (selected.has(seat.data.id) ? { fillStyle: "blue" } : undefined),
});
engine.render();
```

Because `styleOf` resolves at paint time, it reads external state **live**. A selection change is now just:

```typescript
engine.onClick = (coords) => {
    const hit = engine.hitTestFirst(coords.raw);
    if (!hit) return;
    selected.add(hit.item.data.id);
    engine.render(); // no re-registration, no index rebuild
};
```

The items array is registered once and never touched again — no `map` copy, no spatial index rebuild, no hit-test re-registration. The registration `id` is still useful alongside it for actual geometry changes.

Rules of thumb:

- Identify items through `item.data` (the same convention as `hitTest` results); most items should return `undefined`.
- The returned object **overlays** the item's `style` — return only the fields that change (`{ fillStyle: "blue" }` keeps the item's stroke).
- Line and path decorations cannot change `lineWidth`/`lineWidthPx` (or `cornerRadius` for paths): those feed hit-test geometry resolved at registration time, and the types enforce it. A width change is a geometry change — for lines, put it in the item's own `style` (registration-time, so hit testing follows); otherwise re-register.
- For `drawLine`, `styleOf` overlays both the call-level `style` and the item's own `style` per item — use item styles for static per-line looks and `styleOf` for state-driven ones (selection, hover).
- Static draw methods do not support `styleOf`: their cache replays a recorded image, so per-frame decoration cannot apply. Changing styles is dynamic content.

What a decoration may change differs by primitive. Each rule is right for its own hit-test geometry, but the differences are easy to miss if you assume "it's all `styleOf`, it all behaves the same":

| Primitive     | May change                                       | May not change                                       | Per-item width/geometry instead |
| :------------ | :----------------------------------------------- | :--------------------------------------------------- | :------------------------------ |
| Rect / Circle | full style, `lineWidth`/`lineWidthPx` included   | -                                                    | already allowed here            |
| Text          | full text style                                  | -                                                    | -                               |
| Line          | `strokeStyle`, `lineDash`/`lineDashPx`           | `lineWidth`/`lineWidthPx`                            | re-register with the new width  |
| Path          | `strokeStyle`, dash, `fillStyle` (see below)     | `lineWidth`/`lineWidthPx`, `cornerRadius`/`cornerRadiusPx` | re-register with the new values |

Why the split: a rect/circle border never feeds hit-test geometry (the hit area is the box/disc), so decorating its width is safe. A line/path hit corridor derives from the stroke width — and a path outline from its corner radius — resolved at registration time, so a paint-time change would silently desync what you see from what you can click. Path quirk from the same family: decorating an unfilled path with `fillStyle` paints the fill, but hit testing stays on the stroke.

### Show/Hide by State (`options.visibleOf`)

`visibleOf` is `styleOf`'s sibling for visibility. The dynamic draw methods (`drawRect`, `drawCircle`, `drawText`, `drawLine`, `drawPath`, and — unlike `styleOf` — `drawImage`) accept a `visibleOf` callback that runs per item: return `false` to skip the item for that frame — it is neither painted nor hit-testable. `true` or `undefined` keeps it. Like `styleOf`, it reads external state live, so toggling a category is a set mutation plus `render()` — no filtered array copy, no re-registration, no spatial index rebuild:

```typescript
const hiddenCategories = new Set<string>();

engine.drawRect(markers, 1, {
    id: "markers",
    visibleOf: (marker) => !hiddenCategories.has(marker.data.category),
});

// Toggling a filter checkbox:
hiddenCategories.add("shops");
engine.render(); // shops disappear — and stop hit-testing — immediately
```

A hidden item never hits: `hitTest`/`hitTestFirst`/`hitTestRect` skip it and report whatever is underneath. Like `styleOf`, `visibleOf` is dynamic-only — static draw methods replay a recorded image, so per-frame visibility cannot apply.

### Per-Item Hit-Test Opt-Out (`options.interactiveOf`)

The hit-tested draw methods (`drawRect`, `drawCircle`, `drawImage`, `drawLine`, `drawPath`) also accept `interactiveOf`: return `false` to keep an item **painted but transparent to hit queries** — the per-item counterpart of the call-level `hitTest: false`. Queries fall through to items below it, so a decorative badge drawn on top of a unit no longer swallows the unit's clicks:

```typescript
engine.drawCircle(units, 1, { id: "units" });
engine.drawCircle(badges, 2, {
    id: "badges",
    interactiveOf: () => false, // always decorative
});
// hitTestFirst over a badge now returns the unit under it
```

Or state-driven, e.g. disabled entries that should stop reacting without disappearing:

```typescript
engine.drawRect(seats, 1, {
    id: "seats",
    styleOf: (seat) => (disabled.has(seat.data.id) ? { fillStyle: "#9ca3af" } : undefined),
    interactiveOf: (seat) => !disabled.has(seat.data.id),
});
```

The two callbacks compose with a simple rule: `visibleOf: false` wins. A hidden item never hit-tests, regardless of what `interactiveOf` returns; `interactiveOf: false` only covers the "visible but not clickable" case. (Need the reverse — an invisible but tappable area? That is what `hitTest`'s `padding`/`paddingPx` options are for.)

### Remove a Single Draw Call (`DrawHandle`)

Most `draw*()` methods (and `addDrawFunction`) return a **draw handle** that uniquely identifies the registered draw callback.
You can keep this handle and later remove **only that specific draw call** without clearing the whole layer.

This is especially useful for temporary overlays (hover highlights, selections, debug helpers) where you want to "add, then remove" a single draw callback.

```typescript
// Add a temporary overlay
const handle = engine.drawRect(
    { x: 5, y: 5, size: 1, style: { fillStyle: "rgba(255, 255, 0, 0.25)" } },
    3,
);
engine.render();

// Later: remove only this draw callback (no need to clear the entire layer)
engine.removeDrawHandle(handle);
engine.render();
```

You can also use this with custom drawing functions:

```typescript
const hudHandle = engine.addDrawFunction((ctx) => {
    const context = ctx as CanvasRenderingContext2D;
    context.fillStyle = "white";
    context.fillText("HUD", 10, 20);
}, 99);

// Remove HUD when no longer needed
engine.removeDrawHandle(hudHandle);
```

### `clearLayer(layer)`

Clears all draw callbacks from a specific layer.

```typescript
// Clear layer 1 before redrawing
engine.clearLayer(1);
engine.drawRect(updatedRects, 1);
engine.render();
```

### `clearAll()`

Clears all draw callbacks from all layers. Useful for complete scene reset.

```typescript
// Reset everything
engine.clearAll();
// Redraw from scratch
engine.drawRect(background, 0);
engine.drawImage(units, 1);
engine.render();
```

### When to Clear?

| Scenario                | Clear Needed?              | Example                  |
| :---------------------- | :------------------------- | :----------------------- |
| Camera pan/zoom         | ❌ No                      | User drags the map       |
| Object color changes    | ❌ No — use `styleOf`      | Seat selection in cinema |
| Object shown/hidden     | ❌ No — use `visibleOf`    | Category filter toggle   |
| Object added/removed    | ✅ Yes — re-register (`id`) | Placing a tower          |
| Object position changes | ✅ Yes — re-register (`id`) | Moving a unit            |
| Loading new level       | ✅ Yes                     | Game level transition    |

:::tip
If your scene is **static** (objects don't change), you only need to call `drawX()` once at startup. The engine will re-render the same layer content when the camera moves.

If your scene is **dynamic**, split the changes: appearance-only changes (selection, hover, highlight) go through `styleOf` + `render()`, show/hide through `visibleOf` + `render()` — no re-registration at all. Geometry changes (add/remove/move) register with an `id` and re-call `drawX(items, layer, { id })` + `render()`. Reach for `clearLayer()` when you want to wipe a whole layer regardless of what registered on it.
:::

**Static Scene Example (Map):**

```typescript
// Draw once at startup
engine.drawImage(mapTiles, 0);
engine.drawImage(buildings, 1);
engine.render();

// Camera changes only need render()
engine.onCoordsChange = () => {
    engine.render(); // No clear needed, objects are the same
};
```

**Dynamic Scene Example (Cinema Seats):**

```typescript
const selected = new Set<string>();

// Register once: geometry and base styles never change.
engine.drawRect(
    seats.map((s) => ({
        x: s.x,
        y: s.y,
        size: 0.9,
        style: { fillStyle: "green" },
        data: { id: s.id },
    })),
    1,
    {
        id: "seats",
        styleOf: (seat) => (selected.has(seat.data.id) ? { fillStyle: "blue" } : undefined),
    },
);
engine.render();

engine.onClick = (coords) => {
    const seat = findSeat(coords.snapped.x, coords.snapped.y);
    if (seat) {
        selected.has(seat.id) ? selected.delete(seat.id) : selected.add(seat.id);
        engine.render(); // styleOf reads the set live — nothing re-registers
    }
};
```

If seats were added or removed, that would be a geometry change: re-call `drawRect(..., { id: "seats" })` with the new array and the `id` replaces the old registration. `clearLayer(1)` before redrawing also works, but removes *everything* on the layer, not just this registration.

## Rendering

The engine uses a passive rendering approach. It does not run a continuous loop (like `requestAnimationFrame`) unless you implement one. You must explicitly call `render()` to update the canvas when you modify the scene.

### `render()`

Draws the current state of all layers to the canvas.

```typescript
engine.drawRect({ x: 10, y: 10 });
engine.render(); // Must be called to see the rectangle
```

**Automatic Renders:**
The engine automatically calls `render()` when:

- The camera is panned or zoomed.
- The viewport is resized.

For all other changes (adding shapes, changing config, loading images), you must call `render()` manually.

## Exporting an Image

`RendererCanvas` and `RendererWebGL` can paint the scene into a separate canvas, so you can save it as an image. The export does not touch what is on screen: the camera, the viewport and the visible canvas stay as they are.

```typescript
const renderer = new RendererCanvas();
const engine = new CanvasTileEngine(wrapper, config, renderer);
// ... draw ...

// Only the drawn items, cropped to them, on a transparent background
const content = engine.getContentBounds();
if (content) {
    const blob = await renderer.exportBlob({ bounds: content, backgroundColor: "transparent" });

    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "drawing.png";
    link.click();
    URL.revokeObjectURL(link.href);
}
```

| Method                  | Returns             | Description                                                                         |
| :---------------------- | :------------------ | :---------------------------------------------------------------------------------- |
| `exportCanvas(options)` | `HTMLCanvasElement` | A new canvas with the image, not attached to the page.                              |
| `exportBlob(options)`   | `Promise<Blob>`     | The same image encoded. Also takes `type` (default `"image/png"`) and `quality`.    |

| Option            | Default                  | Description                                                                                              |
| :---------------- | :----------------------- | :------------------------------------------------------------------------------------------------------- |
| `bounds`          | the current view         | Item-space area to export, usually `engine.getContentBounds()`. Not limited by `config.bounds`.          |
| `padding`         | `0`                      | Margin around `bounds`, in world units. Ignored without `bounds`.                                        |
| `layers`          | every layer              | `(layer) => boolean`. Return `false` to leave a layer out, for example a grid or a hover highlight.      |
| `pixelRatio`      | `1`                      | Image pixels per CSS pixel. `2` doubles the resolution.                                                  |
| `backgroundColor` | `config.backgroundColor` | Background of the image. Use `"transparent"` for a cutout.                                               |

The image uses the current scale: a 3 x 4 cell area at scale 20 is 60 x 80 px, times `pixelRatio`. To export at a different zoom without changing the view, raise `pixelRatio`.

```typescript
// The artwork on layers 2 and up, without the grid on layer 0, at double resolution
const layers = (layer: number) => layer >= 2;
const bounds = engine.getContentBounds({ layers });
if (bounds) {
    const canvas = renderer.exportCanvas({ bounds, layers, padding: 0.5, pixelRatio: 2, backgroundColor: "transparent" });
}
```

Notes:

- The coordinate overlay and the debug HUD are never part of the image.
- `onDraw` is not on a layer: it is painted without a `layers` filter and skipped with one.
- An image side may not exceed 16384 px (after `pixelRatio`); a larger request throws a `RangeError`. With `RendererWebGL` the GPU's own limit can be lower, which also throws.
- Images drawn from another origin without CORS taint the canvas, and the browser then refuses `exportBlob`. Load them with `crossOrigin` set.
- `drawStatic*` content is re-rendered at the export's `pixelRatio` when that is higher than the screen's, so it stays sharp.
- `RendererWebGL` repaints its own canvases at the export size and back within the same task, so nothing flickers. Draw functions therefore run twice per export.
- Calling an export from inside a draw callback or `onDraw` throws.
- On the server, use `renderToBuffer({ fit: "content" })` instead. See [Server Rendering](../server/rendering.md#fit-the-image-to-the-content).
