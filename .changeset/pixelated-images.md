---
"@canvas-tile-engine/core": minor
"@canvas-tile-engine/renderer-canvas": minor
"@canvas-tile-engine/renderer-webgl": minor
"@canvas-tile-engine/renderer-server": minor
"@canvas-tile-engine/renderer-skia": minor
---

Draw pixel art sharp, and draw your own bitmaps.

- `config.imageSmoothing` (default `true`): set `false` to draw every image with nearest-neighbour sampling, so each source pixel stays a hard-edged square at any zoom. Works in all four renderers, including static images.
- On the web, an image item's `img` is now typed to also accept an `HTMLCanvasElement`, `OffscreenCanvas` or `ImageBitmap` (new `ImageSource` type), so an app can paint pixels into its own canvas and draw it as one image.

```ts
const engine = new CanvasTileEngine(wrapper, { scale: 16, size, imageSmoothing: false }, renderer);
engine.drawImage({ x: 31.5, y: 31.5, size: 64, img: bitmapCanvas }, 1);
```

React Native: images were sampled with nearest neighbour before, whatever their size. They now follow the setting like the other renderers, so an enlarged image is smooth by default. Set `imageSmoothing: false` to keep the previous look.
