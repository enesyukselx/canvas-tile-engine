import { beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasTileEngine } from "../../src/CanvasTileEngine";
import { ItemCollection } from "../../src/modules/ItemCollection";
import type { CanvasTileEngineConfig, DrawHandle, IDrawAPI, IRenderer, Rect } from "../../src/types";

type Mount = Record<string, never>;

/** Draw API that only hands out handles: content bounds are core bookkeeping. */
function createDrawAPI(): IDrawAPI {
    /** A draw method whose layer is its `index`-th argument. */
    const layerAt =
        (index: number, fallback: number) =>
        (...args: unknown[]): DrawHandle => ({
            id: Symbol("draw"),
            layer: (args[index] as number | undefined) ?? fallback,
        });
    return {
        drawRect: layerAt(1, 1),
        drawCircle: layerAt(1, 1),
        drawLine: layerAt(2, 1),
        drawText: layerAt(1, 2),
        drawPath: layerAt(1, 1),
        drawImage: layerAt(1, 1),
        drawStaticRect: layerAt(2, 1),
        drawStaticCircle: layerAt(2, 1),
        drawStaticImage: layerAt(2, 1),
        drawGridLines: layerAt(2, 0),
        addDrawFunction: layerAt(1, 1),
        applyDrawChanges: vi.fn(),
        removeDrawHandle: vi.fn(),
        clearLayer: vi.fn(),
        clearAll: vi.fn(),
        clearStaticCache: vi.fn(),
    } as unknown as IDrawAPI;
}

function createEngine() {
    const drawAPI = createDrawAPI();
    const renderer = {
        init: vi.fn(),
        setupEvents: vi.fn(),
        render: vi.fn(),
        resize: vi.fn(),
        resizeWithAnimation: vi.fn(),
        destroy: vi.fn(),
        getDrawAPI: () => drawAPI,
        getImageLoader: vi.fn(),
    } as unknown as IRenderer<Mount>;
    const config: CanvasTileEngineConfig = { scale: 10, size: { width: 400, height: 300 } };
    return new CanvasTileEngine<Mount>({}, config, renderer);
}

const cell = (x: number, y: number, size = 1): Rect => ({ x, y, size });

describe("CanvasTileEngine.getContentBounds", () => {
    let engine: CanvasTileEngine<Mount>;

    beforeEach(() => {
        engine = createEngine();
    });

    it("narrows to the layers the filter keeps", () => {
        engine.drawRect({ x: 0, y: 0, size: 1 }, 0);
        engine.drawRect({ x: 10, y: 10, size: 1 }, 2);

        expect(engine.getContentBounds({ layers: (layer) => layer >= 2 })).toEqual({
            minX: 9.5,
            maxX: 10.5,
            minY: 9.5,
            maxY: 10.5,
        });
        expect(engine.getContentBounds({ layers: () => false })).toBeNull();
    });

    it("is null while nothing with an extent is registered", () => {
        expect(engine.getContentBounds()).toBeNull();
        engine.drawGridLines(1);
        engine.addDrawFunction(() => {});
        engine.drawRect([]);
        expect(engine.getContentBounds()).toBeNull();
    });

    it("encloses the items of every item draw call", () => {
        engine.drawRect([cell(0, 0), cell(3, 1)]);
        expect(engine.getContentBounds()).toEqual({ minX: -0.5, maxX: 3.5, minY: -0.5, maxY: 1.5 });

        engine.drawCircle({ x: -4, y: 0, size: 2 });
        engine.drawLine({ from: { x: 0, y: 0 }, to: { x: 1, y: 9 } });
        engine.drawText({ x: 10, y: 0, text: "a", size: 1 });
        engine.drawPath({
            points: [
                { x: 0, y: -6 },
                { x: 1, y: -6 },
                { x: 1, y: -5 },
            ],
        });
        engine.drawImage({ x: 0, y: 12, size: 2, img: {} as HTMLImageElement });
        expect(engine.getContentBounds()).toEqual({ minX: -5, maxX: 10.5, minY: -6, maxY: 13 });
    });

    it("includes static registrations", () => {
        engine.drawStaticRect([cell(5, 5, 2)], "rects");
        engine.drawStaticCircle([{ x: -5, y: -5, size: 2 }], "circles");
        engine.drawStaticImage([{ x: 0, y: 20, size: 2, img: {} as HTMLImageElement }], "images");
        expect(engine.getContentBounds()).toEqual({ minX: -6, maxX: 6, minY: -6, maxY: 21 });
    });

    it("drops a registration when its handle, layer or id is removed or replaced", () => {
        const near = engine.drawRect(cell(0, 0), 1);
        engine.drawRect(cell(10, 0), 2);
        engine.drawRect(cell(0, 20), 3, { id: "far" });

        engine.removeDrawHandle(near);
        expect(engine.getContentBounds()).toEqual({ minX: -0.5, maxX: 10.5, minY: -0.5, maxY: 20.5 });

        engine.clearLayer(2);
        expect(engine.getContentBounds()).toEqual({ minX: -0.5, maxX: 0.5, minY: 19.5, maxY: 20.5 });

        engine.drawRect(cell(4, 4), 3, { id: "far" });
        expect(engine.getContentBounds()).toEqual({ minX: 3.5, maxX: 4.5, minY: 3.5, maxY: 4.5 });

        engine.drawStaticRect([cell(0, 0)], "board");
        engine.drawStaticRect([cell(8, 8)], "board");
        expect(engine.getContentBounds()).toEqual({ minX: 3.5, maxX: 8.5, minY: 3.5, maxY: 8.5 });

        engine.clearAll();
        expect(engine.getContentBounds()).toBeNull();
    });

    it("reads the items at call time", () => {
        const items = [cell(0, 0)];
        engine.drawRect(items);
        items.push(cell(6, 0));
        items[0].x = -2;
        expect(engine.getContentBounds()).toEqual({ minX: -2.5, maxX: 6.5, minY: -0.5, maxY: 0.5 });
    });

    it("follows an ItemCollection", () => {
        const collection = new ItemCollection<Rect<{ id: string }>>([{ ...cell(0, 0), data: { id: "a" } }], {
            keyOf: (item) => item.data!.id,
        });
        engine.drawRect(collection);
        expect(engine.getContentBounds()).toEqual({ minX: -0.5, maxX: 0.5, minY: -0.5, maxY: 0.5 });

        collection.insert({ ...cell(4, 2), data: { id: "b" } });
        expect(engine.getContentBounds()).toEqual({ minX: -0.5, maxX: 4.5, minY: -0.5, maxY: 2.5 });

        collection.remove("a");
        expect(engine.getContentBounds()).toEqual({ minX: 3.5, maxX: 4.5, minY: 1.5, maxY: 2.5 });
    });

    it("leaves out items hidden by visibleOf", () => {
        const hidden = new Set<Rect>();
        const items = [cell(0, 0), cell(9, 9)];
        engine.drawRect(items, 1, { visibleOf: (item) => !hidden.has(item) });
        hidden.add(items[1]);
        expect(engine.getContentBounds()).toEqual({ minX: -0.5, maxX: 0.5, minY: -0.5, maxY: 0.5 });
        hidden.add(items[0]);
        expect(engine.getContentBounds()).toBeNull();
    });

    it("cuts a registration to its clip", () => {
        engine.drawRect([cell(0, 0), cell(9, 0)], 1, { clip: { minX: 4, maxX: -0.25, minY: -10, maxY: 10 } });
        expect(engine.getContentBounds()).toEqual({ minX: -0.25, maxX: 4, minY: -0.5, maxY: 0.5 });

        engine.clearAll();
        engine.drawRect(cell(0, 0), 1, { clip: { minX: 5, maxX: 6, minY: 5, maxY: 6 } });
        expect(engine.getContentBounds()).toBeNull();
    });

    it("skips items that draw nothing", () => {
        engine.drawRect([cell(0, 0), { x: NaN, y: 0, size: 1 }, { x: 50, y: 50, size: -1 }]);
        expect(engine.getContentBounds()).toEqual({ minX: -0.5, maxX: 0.5, minY: -0.5, maxY: 0.5 });
    });

    it("is empty after destroy", () => {
        engine.drawRect(cell(0, 0));
        engine.destroy();
        expect(engine.getContentBounds()).toBeNull();
    });
});
