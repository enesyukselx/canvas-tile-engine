import type { Bounds, Config, ExportImageOptions, ICamera, ViewportState } from "@canvas-tile-engine/core";
import { exportView, MAX_EXPORT_SIDE_PX } from "../geometry";

/** The frame an export paints: a viewport in CSS pixels and how to back it. */
export interface ExportFrame {
    width: number;
    height: number;
    pixelRatio: number;
    backgroundColor: string;
}

const UNBOUNDED: Bounds = { minX: -Infinity, maxX: Infinity, minY: -Infinity, maxY: Infinity };

/**
 * Run `paint` with the camera and viewport framing what an export asks for,
 * then put both back exactly as the live canvas needs them, whether `paint`
 * returns or throws.
 *
 * The draw pipeline reads the one camera the engine owns, so an export of
 * another area has to borrow it. Everything here is synchronous: no frame,
 * event or callback can observe the borrowed state.
 * @throws {RangeError} If the options are invalid or the image would be
 * larger than the export size limit.
 */
export function withExportView<T>(
    camera: ICamera,
    viewport: ViewportState,
    config: Config,
    options: ExportImageOptions,
    paint: (frame: ExportFrame) => T,
): T {
    const pixelRatio = options.pixelRatio ?? 1;
    if (!Number.isFinite(pixelRatio) || pixelRatio <= 0) {
        throw new RangeError(`Canvas Tile Engine: export pixelRatio must be greater than 0, got ${pixelRatio}.`);
    }
    const backgroundColor = options.backgroundColor ?? config.get().backgroundColor;
    const size = viewport.getSize();

    if (!options.bounds) {
        if (Math.max(size.width, size.height) * pixelRatio > MAX_EXPORT_SIDE_PX) {
            throw new RangeError(
                `Canvas Tile Engine: the exported image would be over the ${MAX_EXPORT_SIDE_PX} px limit. Lower the pixel ratio.`,
            );
        }
        return paint({ ...size, pixelRatio, backgroundColor });
    }

    const view = exportView(options.bounds, camera.scale, options.padding, pixelRatio);
    // Saved as the raw position: a getCenter/setCenter round trip can come
    // back one float step off, and the view must be left exactly as it was.
    const { x, y } = camera;
    const center = camera.getCenter(size.width, size.height);
    try {
        viewport.setSize(view.width, view.height);
        // The frame is the requested box, wherever config.bounds would hold the camera.
        camera.setBounds(UNBOUNDED);
        camera.setCenter(view.center, view.width, view.height);
        return paint({ width: view.width, height: view.height, pixelRatio, backgroundColor });
    } finally {
        viewport.setSize(size.width, size.height);
        camera.setBounds(config.get().bounds);
        if (camera.setTopLeft) {
            camera.setTopLeft(x, y);
        } else {
            camera.setCenter(center, size.width, size.height);
        }
    }
}

/** A detached canvas backing `frame`, with its 2D context scaled to CSS pixels. */
export function createExportCanvas(frame: ExportFrame): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(frame.width * frame.pixelRatio));
    canvas.height = Math.max(1, Math.round(frame.height * frame.pixelRatio));
    const ctx = canvas.getContext("2d");
    if (!ctx) {
        throw new Error("Canvas Tile Engine: could not create a 2D context for the export.");
    }
    ctx.setTransform(frame.pixelRatio, 0, 0, frame.pixelRatio, 0, 0);
    return { canvas, ctx };
}

/** `canvas.toBlob` as a promise that rejects when the browser cannot encode. */
export function canvasToBlob(canvas: HTMLCanvasElement, type?: string, quality?: number): Promise<Blob> {
    return new Promise((resolve, reject) => {
        canvas.toBlob(
            (blob) => {
                if (blob) {
                    resolve(blob);
                } else {
                    reject(new Error("Canvas Tile Engine: the browser could not encode the exported image."));
                }
            },
            type,
            quality,
        );
    });
}
