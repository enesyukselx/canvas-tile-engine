import { describe, expect, it } from "vitest";
import { exportView, MAX_EXPORT_SIDE_PX } from "../src/geometry";

const BOX = { minX: 9.5, maxX: 12.5, minY: 3.5, maxY: 7.5 };

describe("exportView", () => {
    it("sizes the viewport to the box at the given scale and centers on it", () => {
        expect(exportView(BOX, 20)).toEqual({ width: 60, height: 80, center: { x: 11, y: 5.5 } });
        expect(exportView(BOX, 0.5)).toEqual({ width: 2, height: 2, center: { x: 11, y: 5.5 } });
    });

    it("adds padding on every side without moving the center", () => {
        expect(exportView(BOX, 20, 0.5)).toEqual({ width: 80, height: 100, center: { x: 11, y: 5.5 } });
    });

    it("rounds a fractional size up, but not on float noise", () => {
        expect(exportView({ minX: 0, maxX: 0.25, minY: 0, maxY: 0.26 }, 10)).toMatchObject({ width: 3, height: 3 });
        // 0.1 * 3 is 0.30000000000000004: still 3 px at scale 10, not 4.
        expect(exportView({ minX: 0, maxX: 0.1 * 3, minY: 0, maxY: 1 }, 10).width).toBe(3);
    });

    it("never returns an empty image and accepts corners in any order", () => {
        expect(exportView({ minX: 2, maxX: 2, minY: 3, maxY: 3 }, 20)).toEqual({
            width: 1,
            height: 1,
            center: { x: 2, y: 3 },
        });
        expect(exportView({ minX: 12.5, maxX: 9.5, minY: 7.5, maxY: 3.5 }, 20)).toEqual(exportView(BOX, 20));
    });

    it("rejects non-finite bounds, negative padding and a non-positive pixel ratio", () => {
        expect(() => exportView({ ...BOX, maxX: Infinity }, 20)).toThrow(RangeError);
        expect(() => exportView({ ...BOX, minY: NaN }, 20)).toThrow(RangeError);
        expect(() => exportView(BOX, 20, -0.1)).toThrow(/padding must be 0 or more/);
        expect(() => exportView(BOX, 20, NaN)).toThrow(RangeError);
        expect(() => exportView(BOX, 20, 0, 0)).toThrow(/pixelRatio must be greater than 0/);
    });

    it("refuses an image past the size limit, counting the pixel ratio", () => {
        const wide = { minX: 0, maxX: MAX_EXPORT_SIDE_PX / 20, minY: 0, maxY: 1 };
        expect(exportView(wide, 20).width).toBe(MAX_EXPORT_SIDE_PX);
        expect(() => exportView(wide, 20, 0, 2)).toThrow(/32768x40 px, over the 16384 px limit/);
        expect(() => exportView({ ...wide, maxX: wide.maxX + 1 }, 20)).toThrow(RangeError);
    });
});
