---
"@canvas-tile-engine/core": minor
"@canvas-tile-engine/renderer-canvas": minor
"@canvas-tile-engine/renderer-webgl": minor
"@canvas-tile-engine/renderer-server": minor
"@canvas-tile-engine/react": minor
"@canvas-tile-engine/react-native": minor
---

Export only what was drawn as an image, cropped to it and with a transparent background if you want one.

- core: `engine.getContentBounds({ layers? })` returns the item-space box around every registered item (or `null`), following removals, `visibleOf` and `clip`. New `ExportImageOptions` and `ContentBoundsOptions` types.
- renderer-canvas, renderer-webgl: `renderer.exportCanvas(options)` and `renderer.exportBlob(options)` paint the scene into a separate canvas without touching the view. Options: `bounds`, `padding`, `layers`, `pixelRatio`, `backgroundColor`.
- renderer-server: `renderToBuffer({ fit: "content", padding })` sizes the image to the drawn items, and `cte-render` gains `--fit` and `--padding`.
- react, react-native: the engine handle forwards `getContentBounds` (`null` before mount).

```ts
const bounds = engine.getContentBounds();
if (bounds) {
    const blob = await renderer.exportBlob({ bounds, backgroundColor: "transparent" });
}
```
