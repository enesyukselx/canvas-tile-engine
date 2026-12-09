import type { Bounds, Coords } from "@canvas-tile-engine/core";

/**
 * Longest side, in device pixels, an exported image may have. Past it browsers
 * silently hand back a blank canvas and a native canvas can exhaust memory, so
 * the export throws instead.
 */
export const MAX_EXPORT_SIDE_PX = 16384;

/** Viewport that frames a world rectangle exactly. */
export interface ExportView {
    /** Viewport width in CSS pixels. */
    width: number;
    /** Viewport height in CSS pixels. */
    height: number;
    /** Camera center (item space) that puts the rectangle in the middle. */
    center: Coords;
}

// A box of 3 cells at scale 0.1 * 3 must stay 3 px wide, not round up to 4.
const ROUNDING_SLACK_PX = 1e-6;

/**
 * Viewport size and camera center that show `bounds` (item space, as
 * `itemsBounds` and `getContentBounds` return it) edge to edge at `scale`,
 * with `padding` world units of margin on every side. Fractional pixel sizes
 * round up, so the content is never cut; the spare fraction is split evenly.
 * @throws {RangeError} If an input is not finite, `padding` is negative or the
 * image would be larger than {@link MAX_EXPORT_SIDE_PX} on a side.
 */
export function exportView(bounds: Bounds, scale: number, padding = 0, pixelRatio = 1): ExportView {
    const { minX, maxX, minY, maxY } = bounds;
    if (![minX, maxX, minY, maxY].every(Number.isFinite)) {
        throw new RangeError("Canvas Tile Engine: export bounds must be finite numbers.");
    }
    if (!Number.isFinite(padding) || padding < 0) {
        throw new RangeError(`Canvas Tile Engine: export padding must be 0 or more, got ${padding}.`);
    }
    if (!Number.isFinite(pixelRatio) || pixelRatio <= 0) {
        throw new RangeError(`Canvas Tile Engine: export pixelRatio must be greater than 0, got ${pixelRatio}.`);
    }

    const toPixels = (span: number) =>
        Math.max(1, Math.ceil((Math.abs(span) + 2 * padding) * scale - ROUNDING_SLACK_PX));
    const width = toPixels(maxX - minX);
    const height = toPixels(maxY - minY);
    const longest = Math.max(width, height) * pixelRatio;
    if (longest > MAX_EXPORT_SIDE_PX) {
        throw new RangeError(
            `Canvas Tile Engine: the exported image would be ${Math.round(width * pixelRatio)}x${Math.round(height * pixelRatio)} px, ` +
                `over the ${MAX_EXPORT_SIDE_PX} px limit. Lower the scale or the pixel ratio, or export a smaller area.`,
        );
    }
    return { width, height, center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 } };
}
