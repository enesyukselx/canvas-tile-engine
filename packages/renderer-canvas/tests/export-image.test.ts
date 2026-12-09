// @vitest-environment jsdom
//
// Exports run the real engine and renderer against a real DOM. jsdom has no
// canvas backend, so every canvas hands out a recording 2D context instead;
// pixels are covered by renderer-server, which shares the draw pipeline.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasTileEngine, type CanvasTileEngineConfig, type Rect } from "@canvas-tile-engine/core";
import { RendererCanvas } from "../src/RendererCanvas";

type Call = { name: string; args: unknown[]; fillStyle: unknown };
type RecordingContext = CanvasRenderingContext2D & { calls: Call[] };

/** A 2D context that records every call together with the fill it was made with. */
function recordingContext(): RecordingContext {
    const calls: Call[] = [];
    const props = new Map<PropertyKey, unknown>();
    const ctx = new Proxy({} as Record<PropertyKey, unknown>, {
        get(_target, key) {
            if (key === "calls") {
                return calls;
            }
            if (props.has(key)) {
                return props.get(key);
            }
            if (key === "roundRect" || key === "measureText" || key === "canvas" || key === "then") {
                return undefined;
            }
            return (...args: unknown[]) => {
                calls.push({ name: String(key), args, fillStyle: props.get("fillStyle") });
            };
        },
        set(_target, key, value) {
            props.set(key, value);
            return true;
        },
    });
    return ctx as unknown as RecordingContext;
}

const contexts = new WeakMap<HTMLCanvasElement, RecordingContext>();
const contextOf = (canvas: HTMLCanvasElement) => contexts.get(canvas)!;

/**
 * The rectangles painted on a canvas, as [x, y, w, h, fill]: the background
 * (`fillRect`) followed by the cells, which the pipeline batches as `rect`
 * path segments under their fill.
 */
const fills = (canvas: HTMLCanvasElement) =>
    contextOf(canvas)
        .calls.filter((call) => call.name === "fillRect" || call.name === "rect")
        .map((call) => [...call.args, call.fillStyle]);

const transformOf = (canvas: HTMLCanvasElement) =>
    contextOf(canvas).calls.find((call) => call.name === "setTransform")?.args;

const CONFIG: CanvasTileEngineConfig = {
    scale: 20,
    size: { width: 300, height: 200 },
    backgroundColor: "#101010",
    // Corner space: the camera may not leave cells 0..14 x 0..9.
    bounds: { minX: 0, maxX: 15, minY: 0, maxY: 10 },
};

/** Two cells spanning x 9.5..12.5 and y 3.5..7.5: a 60 x 80 px box at scale 20. */
const CELLS: Rect[] = [
    { x: 10, y: 4, size: 1, style: { fillStyle: "#ef4444" } },
    { x: 12, y: 7, size: 1, style: { fillStyle: "#22c55e" } },
];
const CONTENT = { minX: 9.5, maxX: 12.5, minY: 3.5, maxY: 7.5 };

function setup(config: CanvasTileEngineConfig = CONFIG) {
    const wrapper = document.createElement("div");
    const live = wrapper.appendChild(document.createElement("canvas"));
    const renderer = new RendererCanvas();
    const engine = new CanvasTileEngine(wrapper, config, renderer, { x: 5, y: 5 });
    engine.drawRect(CELLS, 1);
    engine.render();
    return { engine, renderer, live };
}

beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
        if (!contexts.has(this)) {
            contexts.set(this, recordingContext());
        }
        return contexts.get(this)!;
    } as never);
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("RendererCanvas.exportCanvas", () => {
    it("exports the current view at one pixel per CSS pixel by default", () => {
        const { renderer, live } = setup();
        const canvas = renderer.exportCanvas();

        expect(canvas).not.toBe(live);
        expect(canvas.isConnected).toBe(false);
        expect([canvas.width, canvas.height]).toEqual([300, 200]);
        expect(transformOf(canvas)).toEqual([1, 0, 0, 1, 0, 0]);
        expect(fills(canvas)).toEqual(fills(live));
        expect(fills(canvas)[0]).toEqual([0, 0, 300, 200, "#101010"]);
    });

    it("frames exactly the requested bounds, wherever the camera is", () => {
        const { engine, renderer } = setup();
        const canvas = renderer.exportCanvas({ bounds: engine.getContentBounds()! });

        expect(engine.getContentBounds()).toEqual(CONTENT);
        expect([canvas.width, canvas.height]).toEqual([60, 80]);
        expect(fills(canvas)).toEqual([
            [0, 0, 60, 80, "#101010"],
            [0, 0, 20, 20, "#ef4444"],
            [40, 60, 20, 20, "#22c55e"],
        ]);
    });

    it("replaces the background, so a transparent one leaves only the items", () => {
        const { renderer } = setup();
        const canvas = renderer.exportCanvas({ bounds: CONTENT, backgroundColor: "transparent" });

        expect(fills(canvas)[0]).toEqual([0, 0, 60, 80, "transparent"]);
        expect(contextOf(canvas).calls.find((call) => call.name === "clearRect")?.args).toEqual([0, 0, 60, 80]);
        expect(fills(canvas).slice(1)).toEqual([
            [0, 0, 20, 20, "#ef4444"],
            [40, 60, 20, 20, "#22c55e"],
        ]);
    });

    it("adds padding in world units and scales the backing store with pixelRatio", () => {
        const { renderer } = setup();
        const canvas = renderer.exportCanvas({ bounds: CONTENT, padding: 0.5, pixelRatio: 2 });

        expect([canvas.width, canvas.height]).toEqual([160, 200]);
        // Painting stays in CSS pixels; the transform maps them to image pixels.
        expect(transformOf(canvas)).toEqual([2, 0, 0, 2, 0, 0]);
        expect(fills(canvas)).toEqual([
            [0, 0, 80, 100, "#101010"],
            [10, 10, 20, 20, "#ef4444"],
            [50, 70, 20, 20, "#22c55e"],
        ]);
    });

    it("is not held back by config.bounds", () => {
        const { renderer } = setup();
        // Far outside the camera bounds: the engine itself could never show this.
        const canvas = renderer.exportCanvas({ bounds: { minX: 99.5, maxX: 101.5, minY: 49.5, maxY: 50.5 } });

        expect([canvas.width, canvas.height]).toEqual([40, 20]);
        expect(fills(canvas)).toEqual([[0, 0, 40, 20, "#101010"]]);
    });

    it("leaves the camera, the viewport and the live canvas exactly as they were", () => {
        const { engine, renderer, live } = setup();
        const before = {
            center: engine.getCenter(),
            size: engine.getSize(),
            visible: engine.getVisibleBounds(),
            canvas: [live.width, live.height, live.style.width, live.style.height],
            calls: contextOf(live).calls.length,
        };
        const onCoordsChange = vi.fn();
        const onResize = vi.fn();
        engine.onCoordsChange = onCoordsChange;
        engine.onResize = onResize;

        renderer.exportCanvas({ bounds: CONTENT, padding: 3, pixelRatio: 3 });

        expect(engine.getCenter()).toEqual(before.center);
        expect(engine.getSize()).toEqual(before.size);
        expect(engine.getVisibleBounds()).toEqual(before.visible);
        expect([live.width, live.height, live.style.width, live.style.height]).toEqual(before.canvas);
        // Nothing was painted on the live canvas and nobody was notified.
        expect(contextOf(live).calls).toHaveLength(before.calls);
        expect(onCoordsChange).not.toHaveBeenCalled();
        expect(onResize).not.toHaveBeenCalled();

        // config.bounds still hold the camera afterwards.
        engine.setCenter({ x: 500, y: 500 });
        expect(engine.getCenter()).toEqual({ x: 7, y: 4.5 });
    });

    it("puts the camera back bit for bit, whatever the float math of the view", () => {
        // A getCenter/setCenter round trip lands one float step off for about
        // one view in five, so walk enough of them (deterministically) to hit some.
        let seed = 7;
        const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        for (let i = 0; i < 60; i++) {
            const size = { width: 50 + Math.floor(random() * 900), height: 50 + Math.floor(random() * 900) };
            const { engine, renderer } = setup({ scale: 1 + random() * 40, minScale: 0.1, maxScale: 100, size });
            engine.setCenter({ x: (random() - 0.5) * 900, y: (random() - 0.5) * 900 });
            // A zoom gesture leaves the camera where setCenter never would.
            engine.zoomIn(1 + random());
            // onDraw is handed the raw camera position of the frame.
            const positions: unknown[] = [];
            engine.onDraw = (_ctx, topLeft) => void positions.push({ ...topLeft });
            engine.render();

            renderer.exportCanvas({ bounds: CONTENT, padding: 0.3, layers: () => true });
            engine.render();

            expect(positions).toHaveLength(2);
            expect(positions[1]).toStrictEqual(positions[0]);
        }
    });

    it("refuses to run from inside a draw callback instead of recursing", () => {
        const { engine, renderer } = setup();
        let error: unknown;
        engine.addDrawFunction(() => {
            try {
                renderer.exportCanvas();
            } catch (caught) {
                error = caught;
            }
        }, 5);

        engine.render();

        expect(String(error)).toMatch(/cannot be called from inside a draw callback/);
        // The guard is lifted once the frame is done.
        engine.clearLayer(5);
        expect(() => renderer.exportCanvas()).not.toThrow();
    });

    it("restores the view when painting throws", () => {
        const { engine, renderer } = setup();
        const center = engine.getCenter();
        engine.addDrawFunction(() => {
            throw new Error("boom");
        }, 5);

        expect(() => renderer.exportCanvas({ bounds: CONTENT })).toThrow("boom");
        expect(engine.getCenter()).toEqual(center);
        expect(engine.getSize()).toEqual({ width: 300, height: 200 });
    });

    it("includes onDraw and draw functions but not the coordinate overlay or the debug HUD", () => {
        const { engine, renderer, live } = setup({
            ...CONFIG,
            coordinates: { enabled: true, shownScaleRange: { min: 0, max: Infinity } },
            debug: { enabled: true, hud: { enabled: true, coordinates: true } },
        });
        const onDraw = vi.fn();
        const drawFunction = vi.fn();
        engine.onDraw = onDraw;
        engine.addDrawFunction(drawFunction, 3);
        engine.render();
        onDraw.mockClear();
        drawFunction.mockClear();

        const canvas = renderer.exportCanvas({ bounds: CONTENT });

        expect(onDraw).toHaveBeenCalledTimes(1);
        expect(onDraw.mock.calls[0][0]).toBe(contextOf(canvas));
        expect(onDraw.mock.calls[0][2]).toMatchObject({ size: { width: 60, height: 80 }, scale: 20 });
        expect(drawFunction).toHaveBeenCalledTimes(1);
        // The overlays write text on the live canvas only.
        expect(contextOf(live).calls.some((call) => call.name === "fillText")).toBe(true);
        expect(contextOf(canvas).calls.some((call) => call.name === "fillText")).toBe(false);
    });

    it("paints only the layers the filter keeps, and skips onDraw with them", () => {
        const { engine, renderer } = setup();
        engine.drawRect({ x: 11, y: 5, size: 1, style: { fillStyle: "#0000ff" } }, 0);
        const onDraw = vi.fn();
        engine.onDraw = onDraw;
        const layers = (layer: number) => layer >= 1;

        expect(engine.getContentBounds({ layers: (layer) => layer === 0 })).toEqual({
            minX: 10.5,
            maxX: 11.5,
            minY: 4.5,
            maxY: 5.5,
        });
        const canvas = renderer.exportCanvas({ bounds: engine.getContentBounds({ layers })!, layers });

        expect(fills(canvas)).toEqual([
            [0, 0, 60, 80, "#101010"],
            [0, 0, 20, 20, "#ef4444"],
            [40, 60, 20, 20, "#22c55e"],
        ]);
        expect(onDraw).not.toHaveBeenCalled();
    });

    it("carries config.imageSmoothing onto the live and the exported context", () => {
        const pixelated = setup({ ...CONFIG, imageSmoothing: false });
        expect(contextOf(pixelated.live).imageSmoothingEnabled).toBe(false);
        expect(contextOf(pixelated.renderer.exportCanvas({ bounds: CONTENT })).imageSmoothingEnabled).toBe(false);
    });

    it("leaves the smoothing flag alone by default, so an app can manage it itself", () => {
        const { engine, live } = setup();
        // The only way to get pixelated images before config.imageSmoothing existed.
        contextOf(live).imageSmoothingEnabled = false;

        engine.render();

        expect(contextOf(live).imageSmoothingEnabled).toBe(false);
    });

    it("rejects invalid options and oversized images before painting", () => {
        const { renderer } = setup();

        expect(() => renderer.exportCanvas({ pixelRatio: 0 })).toThrow(RangeError);
        expect(() => renderer.exportCanvas({ bounds: CONTENT, padding: -1 })).toThrow(RangeError);
        expect(() => renderer.exportCanvas({ bounds: { ...CONTENT, maxX: Infinity } })).toThrow(RangeError);
        expect(() => renderer.exportCanvas({ bounds: { ...CONTENT, maxX: 2000 } })).toThrow(/over the 16384 px limit/);
        expect(() => renderer.exportCanvas({ pixelRatio: 100 })).toThrow(/over the 16384 px limit/);
    });
});

describe("RendererCanvas.exportBlob", () => {
    it("encodes the exported canvas, PNG unless told otherwise", async () => {
        const { renderer } = setup();
        const blob = new Blob(["image"]);
        const toBlob = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => callback(blob));

        await expect(renderer.exportBlob({ bounds: CONTENT })).resolves.toBe(blob);
        expect(toBlob.mock.contexts[0]).toMatchObject({ width: 60, height: 80 });
        expect(toBlob.mock.calls[0].slice(1)).toEqual([undefined, undefined]);

        await renderer.exportBlob({ type: "image/webp", quality: 0.8 });
        expect(toBlob.mock.calls[1].slice(1)).toEqual(["image/webp", 0.8]);
    });

    it("rejects instead of throwing", async () => {
        const { renderer } = setup();
        vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => callback(null));

        await expect(renderer.exportBlob()).rejects.toThrow("could not encode");
        await expect(renderer.exportBlob({ pixelRatio: -1 })).rejects.toThrow(RangeError);
    });
});
