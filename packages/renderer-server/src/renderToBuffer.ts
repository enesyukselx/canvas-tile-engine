import { CanvasTileEngine, type CanvasTileEngineConfig, type Coords } from "@canvas-tile-engine/core";
import type { Image } from "@napi-rs/canvas";
import { exportView } from "@canvas-tile-engine/renderer-shared/geometry";
import { RendererServer } from "./RendererServer";
import { SERVER_MOUNT, type ImageFormat, type ServerMount } from "./types";

/** Options for the one-shot {@link renderToBuffer} helper. */
export interface RenderToBufferOptions {
    /** Engine configuration (size, scale, background, coordinates, etc.). */
    config: CanvasTileEngineConfig;
    /** Initial center in world coordinates. Default `{ x: 0, y: 0 }`. */
    center?: Coords;
    /** Backing pixel ratio for the exported image (e.g. `2` for retina). Default `1`. */
    pixelRatio?: number;
    /** Output image format. Default `"png"`. */
    format?: ImageFormat;
    /** Quality 0–100 for `jpeg`/`webp` output (ignored for `png`). */
    quality?: number;
    /**
     * `"content"` sizes the image to what `draw` registered instead of
     * `config.size`: the frame is `engine.getContentBounds()` at the engine's
     * scale, so `center`, `config.size` and `config.bounds` no longer decide
     * what is in it. Pair it with `backgroundColor: "transparent"` (PNG or
     * WebP) to get the drawn items alone. When nothing drawn has bounds, the
     * image keeps `config.size` and `center`.
     * @throws {RangeError} From the returned promise, if the image would be
     * larger than 16384 px on a side.
     */
    fit?: "content";
    /** World units of margin kept around the content when `fit` is set. Default `0`. */
    padding?: number;
    /**
     * Register draw calls on the engine. May be async — e.g. to `await`
     * `engine.images.load(...)` before drawing images.
     */
    draw?: (engine: CanvasTileEngine<ServerMount, Image>) => void | Promise<void>;
}

/**
 * Render a map to an image `Buffer` in one call — wires up the engine and the
 * headless renderer, runs your `draw` callback, renders a single frame, and
 * encodes the result.
 *
 * @example
 * ```ts
 * const png = await renderToBuffer({
 *   config: { scale: 32, size: { width: 800, height: 600 }, backgroundColor: "#0b1021" },
 *   center: { x: 0, y: 0 },
 *   pixelRatio: 2,
 *   draw: (engine) => {
 *     engine.drawGridLines(1, 1, "#243", 0);
 *     engine.drawRect({ x: 0, y: 0, size: 1, style: { fillStyle: "#4ade80" } }, 1);
 *   },
 * });
 * await fs.writeFile("map.png", png);
 * ```
 */
export async function renderToBuffer(options: RenderToBufferOptions): Promise<Buffer> {
    const { config, center, pixelRatio, format = "png", quality, draw, fit, padding } = options;

    const renderer = new RendererServer({ pixelRatio });
    const engine = new CanvasTileEngine<ServerMount, Image>(SERVER_MOUNT, config, renderer, center);

    try {
        if (draw) {
            await draw(engine);
        }
        if (fit === "content") {
            fitToContent(engine, renderer, padding);
        }
        engine.render();
        return await renderer.encode(format, quality);
    } finally {
        engine.destroy();
    }
}

/** Resize and move the view so it frames exactly what is drawn. */
function fitToContent(engine: CanvasTileEngine<ServerMount, Image>, renderer: RendererServer, padding?: number): void {
    const content = engine.getContentBounds();
    if (!content) {
        return;
    }
    const view = exportView(content, engine.getScale(), padding, renderer.getPixelRatio());
    // The frame is the content, wherever config.bounds would hold the camera.
    engine.setBounds({ minX: -Infinity, maxX: Infinity, minY: -Infinity, maxY: Infinity });
    // Not engine.resize(): that is disabled for a `responsive` (browser) config.
    renderer.resize(view.width, view.height);
    engine.setCenter(view.center);
}
