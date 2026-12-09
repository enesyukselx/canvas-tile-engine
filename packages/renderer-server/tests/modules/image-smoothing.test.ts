import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { renderToBuffer } from "../../src";

/** A 2 x 1 px image: one red pixel, one blue pixel. */
async function twoPixels() {
    const canvas = createCanvas(2, 1);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ff0000";
    ctx.fillRect(0, 0, 1, 1);
    ctx.fillStyle = "#0000ff";
    ctx.fillRect(1, 0, 1, 1);
    return loadImage(canvas.toBuffer("image/png"));
}

/** Draw the image 80 px wide (40 px per source pixel) and read the middle row. */
async function render(imageSmoothing: boolean | undefined, how: "dynamic" | "static") {
    const img = await twoPixels();
    const png = PNG.sync.read(
        await renderToBuffer({
            config: { scale: 10, size: { width: 80, height: 40 }, backgroundColor: "#000000", imageSmoothing },
            center: { x: 3.5, y: 1.5 },
            draw: (engine) => {
                const item = { x: 3.5, y: 1.5, size: 8, img };
                if (how === "static") {
                    engine.drawStaticImage([item], "bitmap", 1);
                } else {
                    engine.drawImage(item, 1);
                }
            },
        }),
    );
    return (x: number) => [...png.data.subarray((20 * png.width + x) * 4, (20 * png.width + x) * 4 + 3)];
}

describe.each(["dynamic", "static"] as const)("config.imageSmoothing on the server (%s image)", (how) => {
    it("keeps every source pixel a hard-edged block when off", async () => {
        const pixel = await render(false, how);

        // Right up to the seam, on both sides.
        expect(pixel(2)).toEqual([255, 0, 0]);
        expect(pixel(39)).toEqual([255, 0, 0]);
        expect(pixel(40)).toEqual([0, 0, 255]);
        expect(pixel(77)).toEqual([0, 0, 255]);
    });

    it("blends across the seam by default", async () => {
        const pixel = await render(undefined, how);
        const [red, , blue] = pixel(39);

        expect(red).toBeLessThan(255);
        expect(blue).toBeGreaterThan(0);
    });
});
