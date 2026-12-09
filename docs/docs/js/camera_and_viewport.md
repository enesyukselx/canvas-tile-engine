---
sidebar_position: 4
---

# Camera & Viewport

The engine uses a virtual camera system to navigate the infinite grid. The camera is always focused on a specific **center coordinate** in the world.

## Camera Concepts

-   **Center-Based**: The camera is defined by the world coordinate at the exact center of the viewport.
-   **Infinite Grid**: You can pan infinitely in any direction.
-   **Zoom**: Controls how many pixels a single grid unit occupies (`scale`).

## Programmatic Control

You can move the camera using the engine instance.

### Interrupting an Animation

Camera commands replace earlier work on the same channel:

- `setCenter` and `goCenter` cancel the previous move, including a move started by `fitBounds`, while a concurrent zoom keeps running.
- `setScale`, `zoomIn`, `zoomOut`, and `goScale` cancel the previous zoom while a concurrent move keeps running.
- `fitBounds` replaces both the move and zoom, including when it lands instantly.

This also applies to zero-duration and reduced-motion commands and to setters that leave the current value unchanged. Invalid `setCenter`/`setScale` inputs throw before interrupting anything. Interrupted `goCenter` and `goScale` runs do not call their `onComplete` callback. You can issue a replacement command from `onCoordsChange` or `onZoom`; the interrupted frame will not resume the old animation afterward.

### Moving the Camera

#### `goCenter(x, y, duration?)`

Smoothly animates the camera to a new position.

| Parameter  | Type     | Default      | Description               |
| :--------- | :------- | :----------- | :------------------------ |
| `x`        | `number` | **Required** | Target world X.           |
| `y`        | `number` | **Required** | Target world Y.           |
| `duration` | `number` | `500`        | Animation duration in ms. |

```typescript
// Pan to coordinates (15, 20) over 1 second
engine.goCenter(15, 20, 1000);
```

#### `setCenter(center)`

Instantly jumps to a position without animation.

```typescript
engine.setCenter({ x: 0, y: 0 });
```

#### `getCenter()`

Returns the current center coordinates of the view.

```typescript
const center = engine.getCenter();
console.log(center); // { x: 5.5, y: 10.2 }
```

:::note Renamed APIs
:::

#### `getContentBounds(options?)`

Returns the item-space box around every item you registered with the draw calls (`drawRect`, `drawCircle`, `drawImage`, `drawText`, `drawLine`, `drawPath` and the `drawStatic*` variants), or `null` when there is none. Pass it to `fitBounds` to show everything, or to a renderer's `exportCanvas` to save an image of just the drawing.

```typescript
const content = engine.getContentBounds();
if (content) {
    engine.fitBounds(content, { paddingPx: 24 });
}

// Only the artwork on layers 2 and up, not a board or a hover highlight below it
const art = engine.getContentBounds({ layers: (layer) => layer >= 2 });
```

The result follows the registrations live: removed, replaced and cleared draws drop out, items hidden by `visibleOf` are skipped, and a draw's `clip` limits its box. The box is the same estimate as `itemsBounds`: rotation, `origin`, stroke width and screen-pixel sizes (`sizePx`, `fontPx`) are not measured, and text counts as its anchor point. Grid lines, `addDrawFunction` and `onDraw` have no known extent and are left out.

#### `getVisibleBounds()`

Returns the world coordinate bounds of the visible viewport. Values are floored/ceiled to cell boundaries.

```typescript
const bounds = engine.getVisibleBounds();
console.log(bounds); // { minX: 0, maxX: 10, minY: 0, maxY: 10 }

// Use for random placement within visible area
const x = bounds.minX + Math.floor(Math.random() * (bounds.maxX - bounds.minX));
const y = bounds.minY + Math.floor(Math.random() * (bounds.maxY - bounds.minY));
```

| Property | Description                      |
| :------- | :------------------------------- |
| `minX`   | Left edge of viewport (floored)  |
| `maxX`   | Right edge of viewport (ceiled)  |
| `minY`   | Top edge of viewport (floored)   |
| `maxY`   | Bottom edge of viewport (ceiled) |

### Zooming

Zooming is primarily handled by user interaction (mouse wheel), but you can configure the limits and control zoom programmatically.

**Configuration:**

```typescript
const config = {
    scale: 20, // Initial zoom (pixels per grid unit)
    minScale: 10, // Minimum zoom out
    maxScale: 100, // Maximum zoom in
    eventHandlers: {
        zoom: true, // Enable mouse wheel zoom
    },
};
```

#### `zoomIn(factor?)`

Zooms in by a given factor, centered on the viewport.

| Parameter | Type     | Default | Description                                  |
| :-------- | :------- | :------ | :------------------------------------------- |
| `factor`  | `number` | `1.5`   | Zoom multiplier. Higher values zoom in more. |

```typescript
engine.zoomIn(); // Zoom in by 1.5x
engine.zoomIn(2); // Zoom in by 2x
```

#### `zoomOut(factor?)`

Zooms out by a given factor, centered on the viewport.

| Parameter | Type     | Default | Description                                   |
| :-------- | :------- | :------ | :-------------------------------------------- |
| `factor`  | `number` | `1.5`   | Zoom multiplier. Higher values zoom out more. |

```typescript
engine.zoomOut(); // Zoom out by 1.5x
engine.zoomOut(2); // Zoom out by 2x
```

#### `getScale()`

Returns the current zoom scale.

```typescript
const scale = engine.getScale();
console.log(scale); // 50
```

#### `setScale(scale)`

Sets the zoom level directly. The value is clamped to `minScale` and `maxScale` bounds, and the change is anchored at the viewport center (matching `goScale`/`zoomIn`/`zoomOut`).

| Parameter | Type     | Description                                    |
| :-------- | :------- | :--------------------------------------------- |
| `scale`   | `number` | The desired zoom level (pixels per grid unit). |

```typescript
// Set zoom to 50 pixels per grid unit
engine.setScale(50);

// Zoom in (larger scale = more zoomed in)
engine.setScale(100);

// Zoom out (smaller scale = more zoomed out)
engine.setScale(10);
```

#### `goScale(scale, duration?, onComplete?)`

Smoothly animates the zoom level to a target value, like `goCenter` does for position. The zoom is anchored at the viewport center (matching `zoomIn`/`zoomOut`), and the target is clamped to `minScale` and `maxScale` bounds.

| Parameter    | Type       | Default      | Description                                    |
| :----------- | :--------- | :----------- | :--------------------------------------------- |
| `scale`      | `number`   | **Required** | The desired zoom level (pixels per grid unit). |
| `duration`   | `number`   | `500`        | Animation duration in ms. `0` = instant.       |
| `onComplete` | `function` | -            | Called when the animation finishes.            |

```typescript
// Smoothly zoom to 100 pixels per grid unit over 1 second
engine.goScale(100, 1000);

// Combine with goCenter for a fly-to effect
engine.goCenter(15, 20, 1000);
engine.goScale(50, 1000);
```

#### `setScaleLimits(minScale, maxScale)`

Updates the `minScale` and `maxScale` limits at runtime. All zooming (gestures, `setScale`, `goScale`, `zoomIn`, `zoomOut`) clamps to the new range, and the current scale is clamped into it immediately (firing `onZoom` if it changes).

| Parameter  | Type     | Description                                 |
| :--------- | :------- | :------------------------------------------ |
| `minScale` | `number` | New minimum zoom level. Must be positive.   |
| `maxScale` | `number` | New maximum zoom level. Must be >= minScale. |

```typescript
// Allow zooming between 10 and 200 pixels per grid unit
engine.setScaleLimits(10, 200);

// Lock the zoom at the current scale
const scale = engine.getScale();
engine.setScaleLimits(scale, scale);
```

Throws a `ConfigValidationError` if either limit is not a positive finite number or `minScale` is greater than `maxScale`.

#### `fitBounds(bounds, options?)`

Fits a world-space rectangle into the viewport: centers the view on the rectangle and picks the largest scale that keeps the whole (padded) area visible, clamped to the scale limits. Animated by default. Not related to `setBounds`, which restricts camera movement.

| Parameter | Type | Description |
| :-------- | :--- | :---------- |
| `bounds` | `{ minX, maxX, minY, maxY }` | Rectangle to fit. Every edge must be finite. |
| `options.padding` | `number` | Extra world-unit margin on every side; scales with the content. Default `0`. |
| `options.paddingPx` | `number` | Screen-pixel margin kept free on every side, independent of the content's world size. Wins over `padding`. |
| `options.durationMs` | `number` | Animation duration in ms. Default `500`; `0` = instant. |
| `options.onComplete` | `function` | Called when the fit completes. |

Returns `{ scale, fitted }`: the scale the fit targets after clamping, and whether the whole rectangle actually ends up visible. `fitted` is `false` only when `minScale` floors the fit — the area needs a smaller scale than the configured minimum, so the view shows less than you asked for. Clamping at `maxScale` leaves the rectangle fully visible (just with room around it), so that stays `true`.

```typescript
if (!engine.fitBounds(boardBounds).fitted) {
    // minScale is too high to show the whole board — lower the limit or
    // tell the user they are seeing part of it.
}
```

`padding` is world units: it grows the fitted area, so the visual margin stays proportional to the content (a 10x larger board needs a 10x larger padding for the same framing). `paddingPx` shrinks the viewport instead: "24px of air" frames a 3-cell selection and a 10k-cell board identically — the right choice for fit-to-selection UI. The same world/px pair as `hitTest`'s `padding`/`paddingPx`.

`bounds` is an area, not a range of cell indices. Cell `k` spans `[k-0.5, k+0.5]`, so a board of cells `0..31` covers `-0.5..31.5` and centers on `15.5`. Passing `0..32` fits the same 32-unit width but centers the view on `16`, half a cell off.

```typescript
// Show the whole 32x32 board (cells 0..31) with one cell of margin
engine.fitBounds({ minX: -0.5, maxX: 31.5, minY: -0.5, maxY: 31.5 }, { padding: 1 });

// 24px of air around any selection, small or huge
engine.fitBounds(selectionBounds, { paddingPx: 24 });

// Jump to a selection instantly
engine.fitBounds(selectionBounds, { durationMs: 0 });
```

Throws a `ConfigValidationError` if an edge is not finite, `min >= max` on an axis, or a padding value is negative. A `paddingPx` too large for the viewport is clamped (at least 1px of fit area per axis) and the result rides the scale limits.

#### `setAccessibility(patch)`

Update accessibility preferences at runtime — the accessible name, its description, the semantic role, or whether the surface is a tab stop. The patch is merged, not replaced, and the DOM renderers re-apply their attributes in response.

```typescript
engine.setAccessibility({ label: `Floor ${floor} seating chart` });
```

This exists because the React bindings read `config` once on mount, so a name that could never change afterwards would be useless. See [Configuration](../introduction/config.md) for the fields.

#### `onAccessibilityChange(listener)`

Subscribe to `setAccessibility` calls; returns an unsubscribe function. The DOM renderers already listen internally to re-apply their attributes, so this is only for a host that renders the accessible surface itself.

```typescript
const stop = engine.onAccessibilityChange(() => {
    console.log(engine.getConfig().accessibility.label);
});
```



#### `setReducedMotion(value)` / `getReducedMotion()`

Replace the reduced-motion preference at runtime, and read the value actually in effect.

| Parameter | Type | Description |
| :-------- | :--- | :---------- |
| `value` | `boolean \| "auto"` | `"auto"` (default) follows the platform; `true`/`false` are explicit choices the platform can never override. |

```typescript
// Follow the OS setting (the default)
engine.setReducedMotion("auto");

// Force animation on regardless of the OS
engine.setReducedMotion(false);

if (engine.getReducedMotion()) {
    // Skip your own transitions too — the engine only covers its own.
}
```

When in effect, every engine-driven camera animation lands instantly: `goCenter`, `goScale`, `fitBounds` and `resize`. It **overrides an explicitly passed `durationMs`**, which is the point of the preference — the escape hatch is `setReducedMotion(false)`, not a per-call duration.

Scope is deliberately narrow. `SpriteAnimator` and anything your app draws itself are **not** covered; call `animator.stop()` yourself if you need WCAG SC 2.2.2.

On the web the platform signal is `prefers-reduced-motion`, read by the Canvas2D and WebGL renderers. On React Native the binding subscribes to `AccessibilityInfo`. A custom third-party renderer that pushes no signal leaves `"auto"` resolving to `false` — which is why `setReducedMotion(true)` exists as an app-level override.

`getReducedMotion()` returns the resolved boolean; `getConfig().accessibility.reducedMotion` reports the preference, which may still be `"auto"`.


## Viewport & Resizing

The viewport is the visible area of the canvas. The engine can handle resizing automatically or manually.

### Auto-Resizing

If `eventHandlers.resize` is enabled in the config, the engine will automatically adjust the canvas size when its container changes size.

```typescript
const config = {
    // ...
    eventHandlers: {
        resize: true,
    },
};
```

### Manual Resizing

#### `resize(width, height, duration?)`

You can manually trigger a resize, optionally with an animation. This is useful for UI-driven layout changes.

```typescript
// Resize canvas to 800x600 over 500ms
engine.resize(800, 600, 500);
```

#### `getSize()`

Returns the current dimensions of the canvas in pixels.

```typescript
const size = engine.getSize(); // { width: 1920, height: 1080 }
```

## Events

Listen to camera and viewport changes to sync your UI.

### `onCoordsChange`

Fires whenever the camera moves (pan, zoom, or animation).

```typescript
engine.onCoordsChange = (center) => {
    updateMiniMap(center);
    updateCoordinatesHUD(center);
};
```

### `onResize`

Fires when the canvas dimensions change.

```typescript
engine.onResize = () => {
    console.log("Viewport resized");
};
```
