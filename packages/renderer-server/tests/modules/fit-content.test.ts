import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import type { CanvasTileEngineConfig, Rect } from "@canvas-tile-engine/core";
import { renderToBuffer, type RenderToBufferOptions } from "../../src";

const RED = "#ef4444";
const GREEN = "#22c55e";

/** Three cells spanning x 9.5..12.5 and y 3.5..7.5: a 3 x 4 cell box with holes. */
const CELLS: Rect[] = [
    { x: 10, y: 4, size: 1, style: { fillStyle: RED } },
    { x: 12, y: 5, size: 1, style: { fillStyle: GREEN } },
    { x: 11, y: 7, size: 1, style: { fillStyle: RED } },
];

const CONFIG: CanvasTileEngineConfig = {
    scale: 20,
    size: { width: 300, height: 200 },
    backgroundColor: "transparent",
};

async function render(options: Partial<RenderToBufferOptions> = {}) {
    const png = PNG.sync.read(
        await renderToBuffer({
            config: CONFIG,
            fit: "content",
            draw: (engine) => {
                engine.drawRect(CELLS, 1);
            },
            ...options,
        }),
    );
    const pixel = (x: number, y: number) => {
        const index = (y * png.width + x) * 4;
        return [...png.data.subarray(index, index + 4)];
    };
    return { width: png.width, height: png.height, pixel, data: png.data };
}

describe('renderToBuffer fit: "content"', () => {
    it("sizes the image to the drawn items, whatever config.size and center say", async () => {
        const image = await render({ center: { x: -500, y: 900 } });

        expect([image.width, image.height]).toEqual([60, 80]);
        // Each cell sits where its position in the content box puts it.
        expect(image.pixel(10, 10)).toEqual([239, 68, 68, 255]);
        expect(image.pixel(50, 30)).toEqual([34, 197, 94, 255]);
        expect(image.pixel(30, 70)).toEqual([239, 68, 68, 255]);
        // The cells reach the image edges: nothing is cut and nothing is left over.
        expect(image.pixel(0, 0)).toEqual([239, 68, 68, 255]);
        expect(image.pixel(59, 39)).toEqual([34, 197, 94, 255]);
        expect(image.pixel(39, 79)).toEqual([239, 68, 68, 255]);
    });

    it("leaves everything that is not drawn transparent with a transparent background", async () => {
        const image = await render();

        expect(image.pixel(30, 10)).toEqual([0, 0, 0, 0]);
        expect(image.pixel(59, 0)).toEqual([0, 0, 0, 0]);
        expect(image.pixel(0, 79)).toEqual([0, 0, 0, 0]);
        let opaque = 0;
        for (let index = 3; index < image.data.length; index += 4) {
            if (image.data[index] === 255) {
                opaque++;
            }
        }
        expect(opaque).toBe(3 * 20 * 20);
    });

    it("keeps a margin of `padding` world units on every side", async () => {
        const image = await render({ padding: 0.5 });

        expect([image.width, image.height]).toEqual([80, 100]);
        expect(image.pixel(9, 9)).toEqual([0, 0, 0, 0]);
        expect(image.pixel(10, 10)).toEqual([239, 68, 68, 255]);
        expect(image.pixel(69, 49)).toEqual([34, 197, 94, 255]);
        expect(image.pixel(70, 49)).toEqual([0, 0, 0, 0]);
    });

    it("scales the frame with pixelRatio", async () => {
        const image = await render({ pixelRatio: 2 });

        expect([image.width, image.height]).toEqual([120, 160]);
        expect(image.pixel(0, 0)).toEqual([239, 68, 68, 255]);
        expect(image.pixel(119, 79)).toEqual([34, 197, 94, 255]);
    });

    it("frames the content even where config.bounds would hold the camera", async () => {
        const free = await render();
        const bounded = await render({
            config: { ...CONFIG, bounds: { minX: 0, maxX: 4, minY: 0, maxY: 4 } },
        });

        expect([bounded.width, bounded.height]).toEqual([60, 80]);
        expect(Buffer.compare(Buffer.from(bounded.data), Buffer.from(free.data))).toBe(0);
    });

    it("works on a responsive browser config", async () => {
        const image = await render({ config: { ...CONFIG, responsive: "fill" } });

        expect([image.width, image.height]).toEqual([60, 80]);
        expect(image.pixel(10, 10)).toEqual([239, 68, 68, 255]);
    });

    it("covers every registration and follows camera changes made in draw", async () => {
        const image = await render({
            draw: (engine) => {
                engine.drawRect(CELLS[0], 1);
                engine.drawStaticRect([CELLS[1]], "static", 1);
                engine.drawCircle({ x: 11, y: 7, size: 1, style: { fillStyle: RED } }, 2);
                engine.setScale(10);
            },
        });

        expect([image.width, image.height]).toEqual([30, 40]);
        expect(image.pixel(5, 5)).toEqual([239, 68, 68, 255]);
        expect(image.pixel(25, 15)).toEqual([34, 197, 94, 255]);
        expect(image.pixel(15, 35)).toEqual([239, 68, 68, 255]);
    });

    it("rounds a fractional pixel size up instead of cutting the content", async () => {
        const image = await render({
            config: { ...CONFIG, scale: 10 },
            draw: (engine) => {
                engine.drawRect({ x: 0, y: 0, size: 0.25, style: { fillStyle: RED } }, 1);
            },
        });

        expect([image.width, image.height]).toEqual([3, 3]);
        expect(image.pixel(1, 1)).toEqual([239, 68, 68, 255]);
    });

    it("keeps config.size when nothing drawn has bounds", async () => {
        const image = await render({
            draw: (engine) => {
                engine.drawGridLines(1, 1, "#fff", 0);
            },
        });

        expect([image.width, image.height]).toEqual([300, 200]);
    });

    it("rejects an image larger than the size limit", async () => {
        await expect(
            render({
                draw: (engine) => {
                    engine.drawRect(
                        [
                            { x: 0, y: 0, size: 1 },
                            { x: 5000, y: 0, size: 1 },
                        ],
                        1,
                    );
                },
            }),
        ).rejects.toThrow(/100020x20 px, over the 16384 px limit/);
        await expect(render({ padding: -1 })).rejects.toThrow(RangeError);
    });

    it("does not change the frame without fit", async () => {
        const image = await render({ fit: undefined, padding: 3, center: { x: 11, y: 5.5 } });

        expect([image.width, image.height]).toEqual([300, 200]);
    });
});
