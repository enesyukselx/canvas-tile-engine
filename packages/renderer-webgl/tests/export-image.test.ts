// @vitest-environment jsdom
//
// Exports run the real engine and renderer against a real DOM. jsdom has no
// canvas backends, so the WebGL canvas gets a GL stub that tracks what an
// export depends on (drawing buffer size, viewport, clear colour, draw calls)
// and every 2D canvas a recording context.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasTileEngine, type CanvasTileEngineConfig, type Rect } from "@canvas-tile-engine/core";
import { RendererWebGL } from "../src/RendererWebGL";

type Call = { name: string; args: unknown[] };
type RecordingContext = CanvasRenderingContext2D & { calls: Call[] };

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
                calls.push({ name: String(key), args });
            };
        },
        set(_target, key, value) {
            props.set(key, value);
            return true;
        },
    });
    return ctx as unknown as RecordingContext;
}

/** One GL frame: what it was cleared with and how many batches it drew, at which viewport. */
interface Frame {
    viewport: number[];
    clearColor: number[];
    draws: number;
}

const gpu = {
    /** Largest drawing buffer side this "GPU" allocates; larger canvases are clamped. */
    maxSide: Infinity,
    lost: false,
    frames: [] as Frame[],
};

function glStub(canvas: HTMLCanvasElement): WebGLRenderingContext {
    let viewport: number[] = [];
    let clearColor: number[] = [];
    const overrides: Record<string, unknown> = {
        getExtension: () => null,
        isContextLost: () => gpu.lost,
        viewport(...args: number[]) {
            viewport = args;
        },
        clearColor(...args: number[]) {
            clearColor = args;
        },
        clear() {
            gpu.frames.push({ viewport, clearColor, draws: 0 });
        },
        drawArrays() {
            gpu.frames[gpu.frames.length - 1].draws++;
        },
    };
    const functions: Record<string, unknown> = {};
    return new Proxy(functions, {
        get(target, prop: string) {
            if (prop === "drawingBufferWidth") {
                return Math.min(canvas.width, gpu.maxSide);
            }
            if (prop === "drawingBufferHeight") {
                return Math.min(canvas.height, gpu.maxSide);
            }
            if (prop in overrides) {
                return overrides[prop];
            }
            return (target[prop] ??= () => ({}));
        },
    }) as unknown as WebGLRenderingContext;
}

const contexts = new WeakMap<HTMLCanvasElement, unknown>();
const contextOf = (canvas: HTMLCanvasElement) => contexts.get(canvas) as RecordingContext;

const CONFIG: CanvasTileEngineConfig = {
    scale: 20,
    size: { width: 300, height: 200 },
    backgroundColor: "#ff0000",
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
    const glCanvas = wrapper.appendChild(document.createElement("canvas"));
    const renderer = new RendererWebGL();
    const engine = new CanvasTileEngine(wrapper, config, renderer, { x: 5, y: 5 });
    const overlay = [...wrapper.querySelectorAll("canvas")].find((canvas) => canvas !== glCanvas)!;
    engine.drawRect(CELLS, 1);
    engine.render();
    gpu.frames = [];
    return { engine, renderer, glCanvas, overlay };
}

const sizeOf = (canvas: HTMLCanvasElement) => [canvas.width, canvas.height, canvas.style.width, canvas.style.height];

beforeEach(() => {
    gpu.maxSide = Infinity;
    gpu.lost = false;
    gpu.frames = [];
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
        this: HTMLCanvasElement,
        kind: string,
    ) {
        if (!contexts.has(this)) {
            contexts.set(this, kind === "2d" ? recordingContext() : glStub(this));
        }
        return contexts.get(this);
    } as never);
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("RendererWebGL.exportCanvas", () => {
    it("composites the WebGL surface and the 2D overlay into a detached canvas", () => {
        const { renderer, glCanvas, overlay } = setup();
        const canvas = renderer.exportCanvas();

        expect(canvas.isConnected).toBe(false);
        expect([canvas.width, canvas.height]).toEqual([300, 200]);
        const calls = contextOf(canvas).calls;
        // Copied pixel for pixel, the overlay above the shapes as on screen.
        expect(calls.filter((call) => call.name === "drawImage").map((call) => call.args)).toEqual([
            [glCanvas, 0, 0],
            [overlay, 0, 0],
        ]);
        expect(calls.filter((call) => call.name === "setTransform").at(-1)?.args).toEqual([1, 0, 0, 1, 0, 0]);
    });

    it("renders the requested bounds at the export size, then repaints the screen", () => {
        const { engine, renderer, glCanvas, overlay } = setup();
        const before = [sizeOf(glCanvas), sizeOf(overlay)];
        const seen: number[][] = [];
        engine.addDrawFunction(() => {
            seen.push([glCanvas.width, glCanvas.height, overlay.width, overlay.height]);
        }, 9);

        const canvas = renderer.exportCanvas({ bounds: CONTENT, padding: 0.5, pixelRatio: 2 });

        expect([canvas.width, canvas.height]).toEqual([160, 200]);
        // Both live canvases were at the export size while the export painted...
        expect(seen[0]).toEqual([160, 200, 160, 200]);
        // ...and are back at the on-screen size, with a fresh frame on them.
        expect([sizeOf(glCanvas), sizeOf(overlay)]).toEqual(before);
        expect(gpu.frames.map((frame) => frame.viewport)).toEqual([
            [0, 0, 160, 200],
            [0, 0, 300, 200],
        ]);
        expect(gpu.frames[0].draws).toBeGreaterThan(0);
        // The overlay context is scaled for the export, then for the screen again.
        const transforms = contextOf(overlay)
            .calls.filter((call) => call.name === "setTransform")
            .map((call) => call.args);
        expect(transforms.slice(-3)).toEqual([
            [2, 0, 0, 2, 0, 0],
            [1, 0, 0, 1, 0, 0],
            [1, 0, 0, 1, 0, 0],
        ]);
    });

    it("clears the export with the requested background and the screen with its own", () => {
        const { renderer } = setup();
        // Named colours ("transparent") resolve through a real 2D canvas, which
        // jsdom lacks; the rgba() form is parsed inline and means the same.
        renderer.exportCanvas({ bounds: CONTENT, backgroundColor: "rgba(0, 0, 0, 0)" });

        expect(gpu.frames.map((frame) => frame.clearColor)).toEqual([
            [0, 0, 0, 0],
            [1, 0, 0, 1],
        ]);
    });

    it("paints only the layers the filter keeps", () => {
        const { engine, renderer } = setup();
        const kept = vi.fn();
        const dropped = vi.fn();
        engine.addDrawFunction(kept, 1);
        engine.addDrawFunction(dropped, 0);
        engine.onDraw = dropped;

        renderer.exportCanvas({ bounds: CONTENT, layers: (layer) => layer >= 1 });

        // Once for the export, once for the repaint of the screen.
        expect(kept).toHaveBeenCalledTimes(2);
        // Only the repaint ran the filtered layer and onDraw.
        expect(dropped).toHaveBeenCalledTimes(2);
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
        engine.clearLayer(5);
        expect(() => renderer.exportCanvas()).not.toThrow();
    });

    it("leaves the camera and the viewport exactly as they were", () => {
        const { engine, renderer } = setup();
        const before = { center: engine.getCenter(), size: engine.getSize(), visible: engine.getVisibleBounds() };
        const onCoordsChange = vi.fn();
        engine.onCoordsChange = onCoordsChange;

        renderer.exportCanvas({ bounds: { minX: 99.5, maxX: 101.5, minY: 49.5, maxY: 50.5 } });

        expect(engine.getCenter()).toEqual(before.center);
        expect(engine.getSize()).toEqual(before.size);
        expect(engine.getVisibleBounds()).toEqual(before.visible);
        expect(onCoordsChange).not.toHaveBeenCalled();
        engine.setCenter({ x: 500, y: 500 });
        expect(engine.getCenter()).toEqual({ x: 7, y: 4.5 });
    });

    it("leaves the coordinate overlay and the debug HUD out of the image", () => {
        const { renderer, overlay } = setup({
            ...CONFIG,
            coordinates: { enabled: true, shownScaleRange: { min: 0, max: Infinity } },
        });
        const texts = () => contextOf(overlay).calls.filter((call) => call.name === "fillText").length;
        const perFrame = texts();
        expect(perFrame).toBeGreaterThan(0);

        renderer.exportCanvas({ bounds: CONTENT });

        // Only the repaint of the screen drew labels, not the export pass.
        expect(texts()).toBe(perFrame * 2);
    });

    it("refuses an image this GPU cannot draw, and restores the screen", () => {
        const { engine, renderer, glCanvas, overlay } = setup();
        const before = [sizeOf(glCanvas), sizeOf(overlay)];
        const center = engine.getCenter();
        gpu.maxSide = 4096;

        expect(() => renderer.exportCanvas({ bounds: { minX: 0, maxX: 300, minY: 0, maxY: 1 } })).toThrow(
            /this GPU cannot draw a 6000x20 px image \(it stops at 4096x20\)/,
        );
        expect([sizeOf(glCanvas), sizeOf(overlay)]).toEqual(before);
        expect(engine.getCenter()).toEqual(center);
        expect(gpu.frames.map((frame) => frame.viewport)).toEqual([[0, 0, 300, 200]]);
    });

    it("refuses to export while the context is lost and rejects invalid options", () => {
        const { renderer } = setup();

        expect(() => renderer.exportCanvas({ pixelRatio: 0 })).toThrow(RangeError);
        expect(() => renderer.exportCanvas({ bounds: { ...CONTENT, maxX: 2000 } })).toThrow(/over the 16384 px limit/);
        // A request rejected up front never touched the canvases: no repaint.
        expect(gpu.frames).toHaveLength(0);
        gpu.lost = true;
        expect(() => renderer.exportCanvas()).toThrow("WebGL context is lost");
    });
});

describe("RendererWebGL.exportBlob", () => {
    it("encodes the exported canvas and rejects instead of throwing", async () => {
        const { renderer } = setup();
        const blob = new Blob(["image"]);
        const toBlob = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) => callback(blob));

        await expect(renderer.exportBlob({ bounds: CONTENT, type: "image/webp", quality: 0.5 })).resolves.toBe(blob);
        expect(toBlob.mock.contexts[0]).toMatchObject({ width: 60, height: 80 });
        expect(toBlob.mock.calls[0].slice(1)).toEqual(["image/webp", 0.5]);

        await expect(renderer.exportBlob({ pixelRatio: -1 })).rejects.toThrow(RangeError);
    });
});
