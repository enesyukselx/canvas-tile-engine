import { describe, expect, it } from "vitest";
import { HitTester } from "../../src/modules/HitTester";
import type { DrawHandle, PathItem } from "../../src/types";

const handle = (layer: number): DrawHandle => ({ id: Symbol("h"), layer });

describe("HitTester geometry", () => {
    it("hits a default rect inside its cell box and misses outside", () => {
        const ht = new HitTester();
        ht.register(handle(1), "rect", { x: 2, y: 3, size: 1 }, 1);

        // size 1, cell-center origin: box spans [1.5, 2.5] x [2.5, 3.5]
        expect(ht.hitTestFirst({ x: 2, y: 3 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 2.49, y: 3.49 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 2.51, y: 3 })).toBeUndefined();
        expect(ht.hitTestFirst({ x: 2, y: 3.51 })).toBeUndefined();
    });

    it("honors size and self-mode origin", () => {
        const ht = new HitTester();
        // self origin {0,0}: box spans [x, x+size]
        ht.register(handle(1), "rect", { x: 1, y: 1, size: 2, origin: { mode: "self", x: 0, y: 0 } }, 1);

        expect(ht.hitTestFirst({ x: 1.1, y: 1.1 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 2.9, y: 2.9 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 0.9, y: 1.5 })).toBeUndefined();
        expect(ht.hitTestFirst({ x: 3.1, y: 1.5 })).toBeUndefined();
    });

    it("inverse-rotates the point for rotated rects", () => {
        const ht = new HitTester();
        // size 1 at (0,0): box [-0.5, 0.5]^2, rotated 45 degrees around its center
        ht.register(handle(1), "rect", { x: 0, y: 0, size: 1, rotate: 45 }, 1);

        // On the x axis the rotated square reaches sqrt(2)/2 ~ 0.707
        expect(ht.hitTestFirst({ x: 0.68, y: 0 })).toBeDefined();
        // The unrotated corner (0.45, 0.45) is outside the rotated square
        expect(ht.hitTestFirst({ x: 0.45, y: 0.45 })).toBeUndefined();
    });

    it("tests circles by distance from the center", () => {
        const ht = new HitTester();
        ht.register(handle(1), "circle", { x: 0, y: 0, size: 1 }, 1);

        expect(ht.hitTestFirst({ x: 0.4, y: 0 })).toBeDefined();
        // Inside the bounding box but outside the disc
        expect(ht.hitTestFirst({ x: 0.4, y: 0.4 })).toBeUndefined();
    });

    it("uses the aspect-fit box for images (and the sprite frame when set)", () => {
        const ht = new HitTester();
        const wideImg = { width: 100, height: 50 };
        // size 2 at (0,0): outer box [-1, 1]^2; aspect 2 -> drawn box is 2 x 1
        ht.register(handle(1), "image", { x: 0, y: 0, size: 2, img: wideImg }, 1);

        expect(ht.hitTestFirst({ x: 0.9, y: 0 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 0, y: 0.7 })).toBeUndefined(); // above the fitted box

        // A square sprite frame restores the square box
        const ht2 = new HitTester();
        ht2.register(
            handle(1),
            "image",
            { x: 0, y: 0, size: 2, img: wideImg, sprite: { x: 0, y: 0, w: 50, h: 50 } },
            1,
        );
        expect(ht2.hitTestFirst({ x: 0, y: 0.7 })).toBeDefined();
    });

    it("duck-types Skia-style images whose width/height are methods", () => {
        const ht = new HitTester();
        const skiaImg = { width: () => 100, height: () => 50 };
        ht.register(handle(1), "image", { x: 0, y: 0, size: 2, img: skiaImg }, 1);

        expect(ht.hitTestFirst({ x: 0, y: 0.7 })).toBeUndefined();
        expect(ht.hitTestFirst({ x: 0.9, y: 0 })).toBeDefined();
    });
});

describe("HitTester ordering and filtering", () => {
    it("orders hits by layer, then registration, then item index", () => {
        const ht = new HitTester();
        const low = handle(1);
        const highA = handle(3);
        const highB = handle(3);
        ht.register(low, "rect", { x: 0, y: 0, size: 1 }, 1);
        ht.register(highA, "rect", { x: 0, y: 0, size: 1 }, 3);
        ht.register(
            highB,
            "rect",
            [
                { x: 0, y: 0, size: 1 },
                { x: 0, y: 0, size: 1 },
            ],
            3,
        );

        const hits = ht.hitTest({ x: 0, y: 0 });
        expect(hits).toHaveLength(4);
        // Layer 3 first; within it the later registration (highB), its later item first
        expect(hits[0]).toMatchObject({ handle: highB, index: 1, layer: 3 });
        expect(hits[1]).toMatchObject({ handle: highB, index: 0 });
        expect(hits[2]).toMatchObject({ handle: highA, index: 0 });
        expect(hits[3]).toMatchObject({ handle: low, layer: 1 });
    });

    it("filters by layer", () => {
        const ht = new HitTester();
        ht.register(handle(1), "rect", { x: 0, y: 0, size: 1 }, 1);
        ht.register(handle(3), "circle", { x: 0, y: 0, size: 1 }, 3);

        const hits = ht.hitTest({ x: 0, y: 0 }, { layer: 1 });
        expect(hits).toHaveLength(1);
        expect(hits[0].kind).toBe("rect");
    });

    it("forgets items on remove, clearLayer, and clear", () => {
        const ht = new HitTester();
        const a = handle(1);
        const b = handle(2);
        const c = handle(2);
        ht.register(a, "rect", { x: 0, y: 0 }, 1);
        ht.register(b, "rect", { x: 0, y: 0 }, 2);
        ht.register(c, "rect", { x: 0, y: 0 }, 2);

        ht.remove(a);
        expect(ht.hitTest({ x: 0, y: 0 })).toHaveLength(2);

        ht.clearLayer(2);
        expect(ht.hitTest({ x: 0, y: 0 })).toHaveLength(0);

        ht.register(a, "rect", { x: 0, y: 0 }, 1);
        ht.clear();
        expect(ht.hitTest({ x: 0, y: 0 })).toHaveLength(0);
    });

    it("returns the original item so attached data survives, typed via the TData param", () => {
        const ht = new HitTester();
        const tile = { x: 0, y: 0, size: 1, data: { id: "castle", hp: 42 } };
        ht.register(handle(1), "rect", tile, 1);

        const hit = ht.hitTestFirst<{ id: string; hp: number }>({ x: 0, y: 0 });
        expect(hit?.item).toBe(tile);
        expect(hit?.item.data?.id).toBe("castle");
        expect(hit?.item.data?.hp).toBe(42);
    });
});

describe("HitTester large datasets (spatial index path)", () => {
    it("finds the right item among 600 and reports its original index", () => {
        const ht = new HitTester();
        // 600 rects on a row: item i sits at x = i * 2
        const items = Array.from({ length: 600 }, (_, i) => ({ x: i * 2, y: 0, size: 1 }));
        ht.register(handle(1), "rect", items, 1);

        const hit = ht.hitTestFirst({ x: 400, y: 0 });
        expect(hit).toBeDefined();
        expect(hit!.index).toBe(200);
        expect(ht.hitTestFirst({ x: 401, y: 0 })).toBeUndefined(); // between two items
    });

    it("does not miss items whose origin shifts the box away from the anchor", () => {
        const ht = new HitTester();
        const items = Array.from({ length: 600 }, (_, i) => ({
            x: i * 2,
            y: 0,
            size: 1,
            origin: { mode: "cell" as const, x: 1, y: 0.5 },
        }));
        // origin.x = 1 shifts each box half a cell right: box spans [x, x+1]
        ht.register(handle(1), "rect", items, 1);

        const hit = ht.hitTestFirst({ x: 400.9, y: 0 });
        expect(hit).toBeDefined();
        expect(hit!.index).toBe(200);
    });
});

describe("HitTester non-square rects", () => {
    it("uses width/height boxes with cell-center origin", () => {
        const ht = new HitTester();
        // cell origin: box spans [0,4] x [1,3]
        ht.register(handle(1), "rect", { x: 2, y: 2, width: 4, height: 2 }, 1);

        expect(ht.hitTestFirst({ x: 0.1, y: 1.1 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 3.9, y: 2.9 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 0.1, y: 0.9 })).toBeUndefined(); // above the box
        expect(ht.hitTestFirst({ x: 4.1, y: 2 })).toBeUndefined(); // right of the box
    });

    it("anchors per axis with self-mode origin", () => {
        const ht = new HitTester();
        // self {0,0}: box spans [1,3] x [1,2]
        ht.register(handle(1), "rect", { x: 1, y: 1, width: 2, height: 1, origin: { mode: "self", x: 0, y: 0 } }, 1);

        expect(ht.hitTestFirst({ x: 2.9, y: 1.9 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 2.9, y: 2.1 })).toBeUndefined(); // below the 1-high box
    });

    it("inverse-rotates against the non-square box", () => {
        const ht = new HitTester();
        // 2x1 box at origin, rotated 90 degrees: now effectively 1x2
        ht.register(handle(1), "rect", { x: 0, y: 0, width: 2, height: 1, rotate: 90 }, 1);

        expect(ht.hitTestFirst({ x: 0, y: 0.9 })).toBeDefined(); // tall now
        expect(ht.hitTestFirst({ x: 0.9, y: 0 })).toBeUndefined(); // no longer wide
    });

    it("pads spatial-index queries with the max per-axis extent", () => {
        const ht = new HitTester();
        // 600 wide bars: item i anchored at x = i * 10, box spans [i*10 - 4, i*10 + 4]
        const items = Array.from({ length: 600 }, (_, i) => ({ x: i * 10, y: 0, width: 8, height: 1 }));
        ht.register(handle(1), "rect", items, 1);

        const hit = ht.hitTestFirst({ x: 2003.9, y: 0 }); // far edge of item 200's box
        expect(hit).toBeDefined();
        expect(hit!.index).toBe(200);
        expect(ht.hitTestFirst({ x: 2004.1, y: 0 })).toBeUndefined();
    });
});

// Extent contract shared with every renderer: a negative or NaN extent
// empties the item, so it paints nothing and must never hit, padding or not.
describe("HitTester negative and NaN extents", () => {
    const img = { width: 10, height: 10 };
    const invalid = [
        ["rect", { x: 0, y: 0, size: -2 }],
        ["rect", { x: 0, y: 0, size: NaN }],
        ["rect", { x: 0, y: 0, width: -2, height: 2 }],
        ["rect", { x: 0, y: 0, width: 2, height: NaN }],
        ["rect", { x: 0, y: 0, sizePx: -20 }],
        ["rect", { x: 0, y: 0, widthPx: 20, heightPx: -20 }],
        ["circle", { x: 0, y: 0, size: -2 }],
        ["circle", { x: 0, y: 0, size: NaN }],
        ["circle", { x: 0, y: 0, sizePx: -20 }],
        ["image", { x: 0, y: 0, size: -2, img }],
        ["image", { x: 0, y: 0, sizePx: -20, img }],
    ] as const;

    it.each(invalid)("never point-hits a %s with %j", (kind, item) => {
        const ht = new HitTester(() => 10);
        ht.register(handle(1), kind, item, 1);

        expect(ht.hitTest({ x: 0, y: 0 })).toHaveLength(0);
        // Padding grows an item's geometry; it must not grow an empty one.
        expect(ht.hitTest({ x: 0, y: 0 }, { padding: 1.2 })).toHaveLength(0);
        expect(ht.hitTest({ x: 0.5, y: 0.5 }, { padding: 1.2 })).toHaveLength(0);
    });

    it.each(invalid)("never rect-hits a %s with %j", (kind, item) => {
        const ht = new HitTester(() => 10);
        ht.register(handle(1), kind, item, 1);
        const around = { minX: -3, maxX: 3, minY: -3, maxY: 3 };

        expect(ht.hitTestRect(around)).toHaveLength(0);
        expect(ht.hitTestRect(around, { mode: "contain" })).toHaveLength(0);
        expect(ht.hitTestRect({ minX: -0.1, maxX: 0.1, minY: -0.1, maxY: 0.1 })).toHaveLength(0);
    });

    it("applies the contract to static registrations, which read world sizes only", () => {
        const ht = new HitTester(() => 10);
        ht.register(handle(1), "rect", { x: 0, y: 0, size: -2, sizePx: 20 }, 1, { ignoreSizePx: true });
        ht.register(handle(1), "circle", { x: 0, y: 0, size: -2, sizePx: 20 }, 1, { ignoreSizePx: true });

        expect(ht.hitTest({ x: 0, y: 0 }, { padding: 1.2 })).toHaveLength(0);
        expect(ht.hitTestRect({ minX: -3, maxX: 3, minY: -3, maxY: 3 })).toHaveLength(0);
    });

    it("never hits a size-0 item, which paints nothing either", () => {
        const ht = new HitTester();
        ht.register(handle(1), "rect", { x: 0, y: 0, size: 0 }, 1);
        ht.register(handle(1), "circle", { x: 0, y: 0, size: 0 }, 1);

        expect(ht.hitTest({ x: 0, y: 0 }, { padding: 1 })).toHaveLength(0);
    });

    it("keeps a collapsed rect with one valid zero side hittable within padding", () => {
        // It still strokes as a line, so only fully empty boxes are excluded.
        const ht = new HitTester();
        ht.register(handle(1), "rect", { x: 0, y: 0, width: 4, height: 0 }, 1);

        expect(ht.hitTestFirst({ x: 1, y: 0.05 }, { padding: 0.1 })).toBeDefined();
    });

    it("skips invalid items on the spatial-index path without hiding their neighbours", () => {
        const ht = new HitTester();
        const items = Array.from({ length: 600 }, (_, i) => ({ x: i, y: 0, size: i % 2 === 0 ? 1 : -1 }));
        items[100].size = NaN;
        ht.register(handle(1), "circle", items, 1);

        expect(ht.hitTestFirst({ x: 101, y: 0 }, { padding: 0.4 })).toBeUndefined();
        expect(ht.hitTestFirst({ x: 100, y: 0 }, { padding: 0.4 })).toBeUndefined();
        expect(ht.hitTestFirst({ x: 102, y: 0 })?.index).toBe(102);
        expect(ht.hitTestRect({ minX: 99.5, maxX: 104.5, minY: -1, maxY: 1 }).map((hit) => hit.index)).toEqual([
            104, 102,
        ]);
    });
});

// Position contract shared with every renderer: an item whose position,
// endpoint or path geometry is NaN or ±Infinity paints nothing and must never
// hit, on the linear and the spatial-index path alike.
describe("HitTester non-finite positions", () => {
    const img = { width: 10, height: 10 };
    const values = [NaN, Infinity, -Infinity];
    const everywhere = { minX: -1e9, maxX: 1e9, minY: -1e9, maxY: 1e9 };

    it.each(values)("never hits a rect, circle or image at %s", (value) => {
        const ht = new HitTester();
        for (const [kind, extra] of [
            ["rect", { size: 2 }],
            ["circle", { size: 2 }],
            ["image", { size: 2, img }],
        ] as const) {
            ht.register(
                handle(1),
                kind,
                [
                    { x: value, y: 0, ...extra },
                    { x: 0, y: value, ...extra },
                ],
                1,
            );
            ht.register(handle(1), kind, { x: value, y: value, ...extra }, 1, { ignoreSizePx: true });
        }

        expect(ht.hitTest({ x: 0, y: 0 }, { padding: 1e6 })).toHaveLength(0);
        expect(ht.hitTest({ x: value, y: value })).toHaveLength(0);
        expect(ht.hitTestRect(everywhere)).toHaveLength(0);
        expect(ht.hitTestRect(everywhere, { mode: "contain" })).toHaveLength(0);
    });

    it.each(values)("never hits a line with an endpoint coordinate of %s", (value) => {
        const ht = new HitTester(() => 40);
        ht.register(
            handle(1),
            "line",
            [
                { from: { x: 0, y: 0 }, to: { x: value, y: 0 } },
                { from: { x: 0, y: value }, to: { x: 4, y: 0 } },
            ],
            1,
            { style: { strokeStyle: "red", lineWidthPx: 8 } },
        );

        expect(ht.hitTest({ x: 1, y: 0 }, { padding: 1 })).toHaveLength(0);
        expect(ht.hitTestRect({ minX: 0.5, maxX: 3, minY: -1, maxY: 1 })).toHaveLength(0);
    });

    it.each(values)("never hits a points path with a %s vertex", (value) => {
        const ht = new HitTester(() => 40);
        const style = { fillStyle: "red", strokeStyle: "red", lineWidthPx: 8 };
        // Every segment but the ones touching the bad vertex is finite.
        ht.register(
            handle(1),
            "path",
            [
                {
                    points: [
                        { x: 0, y: 0 },
                        { x: value, y: 2 },
                        { x: 4, y: 0 },
                        { x: 4, y: 4 },
                        { x: 0, y: 4 },
                    ],
                    style,
                },
                {
                    points: [
                        { x: 4, y: 0 },
                        { x: 4, y: 4 },
                        { x: value, y: 4 },
                    ],
                    closed: true,
                    style: { ...style, cornerRadius: 0.5 },
                },
            ],
            1,
        );

        expect(ht.hitTest({ x: 4, y: 2 }, { padding: 0.5 })).toHaveLength(0);
        expect(ht.hitTest({ x: 3, y: 1 })).toHaveLength(0);
        expect(ht.hitTestRect({ minX: 3.5, maxX: 4.5, minY: 1, maxY: 3 })).toHaveLength(0);
    });

    it("indexes a non-finite item nowhere, so its neighbours still hit past 500 items", () => {
        const ht = new HitTester();
        const items = Array.from({ length: 600 }, (_, i) => ({ x: i, y: 0, size: 1 }));
        items[100].x = NaN;
        items[200].y = Infinity;
        ht.register(handle(1), "rect", items, 1);

        expect(ht.hitTestFirst({ x: 101, y: 0 })?.index).toBe(101);
        expect(ht.hitTestFirst({ x: 300, y: 0 })?.index).toBe(300);
        expect(ht.hitTestFirst({ x: 200, y: 0 })).toBeUndefined();
        expect(ht.hitTestRect({ minX: 98.6, maxX: 102.4, minY: -1, maxY: 1 }).map((hit) => hit.index)).toEqual([
            102, 101, 99,
        ]);
    });
});

describe("HitTester padding", () => {
    it("expands circles by the padding radius", () => {
        const ht = new HitTester();
        // Station-dot scenario: drawn small, hit area kept generous
        ht.register(handle(1), "circle", { x: 0, y: 0, size: 0.95 }, 1);

        // 1.0 from the center, radius is 0.475
        expect(ht.hitTestFirst({ x: 1, y: 0 })).toBeUndefined();
        // padding 0.625 -> effective reach 1.1
        expect(ht.hitTestFirst({ x: 1, y: 0 }, { padding: 0.625 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 1.15, y: 0 }, { padding: 0.625 })).toBeUndefined();
    });

    it("expands rect boxes on every side", () => {
        const ht = new HitTester();
        // size 1, cell-center origin: box spans [1.5, 2.5] x [2.5, 3.5]
        ht.register(handle(1), "rect", { x: 2, y: 3, size: 1 }, 1);

        expect(ht.hitTestFirst({ x: 2.7, y: 3 })).toBeUndefined();
        expect(ht.hitTestFirst({ x: 2.7, y: 3 }, { padding: 0.25 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 1.3, y: 2.3 }, { padding: 0.25 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 2.8, y: 3 }, { padding: 0.25 })).toBeUndefined();
    });

    it("expands rotated rects in their rotated frame", () => {
        const ht = new HitTester();
        ht.register(handle(1), "rect", { x: 0, y: 0, size: 1, rotate: 45 }, 1);

        // Beyond the rotated square's ~0.707 reach on the x axis...
        expect(ht.hitTestFirst({ x: 0.9, y: 0 })).toBeUndefined();
        // ...but inside once each side moves out by 0.2 (reach ~0.99)
        expect(ht.hitTestFirst({ x: 0.9, y: 0 }, { padding: 0.2 })).toBeDefined();
    });

    it("treats negative padding as 0", () => {
        const ht = new HitTester();
        ht.register(handle(1), "circle", { x: 0, y: 0, size: 1 }, 1);

        expect(ht.hitTestFirst({ x: 0.4, y: 0 }, { padding: -5 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 0.6, y: 0 }, { padding: -5 })).toBeUndefined();
    });

    it("also expands the spatial-index query on the 500+ item path", () => {
        const ht = new HitTester();
        const items = Array.from({ length: 600 }, (_, i) => ({ x: i, y: 0, size: 0.2 }));
        ht.register(handle(1), "circle", items, 1);

        // 4 units above item 10: without widening the query by the padding,
        // the default pad (0.5 + maxSize) would not even surface it as a
        // candidate, let alone hit it
        expect(ht.hitTestFirst({ x: 10, y: 4 })).toBeUndefined();
        const hit = ht.hitTestFirst({ x: 10, y: 4 }, { padding: 4 });
        expect(hit).toBeDefined();
        expect(hit!.index).toBe(10);
    });
});

describe("HitTester paths", () => {
    // Scale 40 px/cell: an 8px-wide stroke covers 0.1 world units each side.
    const scaled = () => new HitTester(() => 40);

    it("hits an unfilled path on the stroke, not beside it", () => {
        const ht = scaled();
        const points = [
            { x: 0, y: 0 },
            { x: 4, y: 0 },
        ];
        ht.register(handle(1), "path", { points, style: { strokeStyle: "red", lineWidthPx: 8 } }, 1);

        expect(ht.hitTestFirst({ x: 2, y: 0.05 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 2, y: 0.2 })).toBeUndefined();
        expect(ht.hitTestFirst({ x: -0.2, y: 0 })).toBeUndefined(); // beyond the endpoint
    });

    it("includes the closing segment when closed", () => {
        const points = [
            { x: 0, y: 0 },
            { x: 4, y: 0 },
            { x: 4, y: 4 },
            { x: 0, y: 4 },
        ];
        const open = scaled();
        open.register(handle(1), "path", { points, style: { strokeStyle: "red", lineWidthPx: 8 } }, 1);
        expect(open.hitTestFirst({ x: 0, y: 2 })).toBeUndefined();

        const closed = scaled();
        closed.register(handle(1), "path", { points, closed: true, style: { strokeStyle: "red", lineWidthPx: 8 } }, 1);
        expect(closed.hitTestFirst({ x: 0, y: 2 })).toBeDefined();
        // Interior stays a miss without a fill
        expect(closed.hitTestFirst({ x: 2, y: 2 })).toBeUndefined();
    });

    it("hits a filled path on its interior", () => {
        const ht = scaled();
        const points = [
            { x: 0, y: 0 },
            { x: 4, y: 0 },
            { x: 4, y: 4 },
            { x: 0, y: 4 },
        ];
        ht.register(handle(1), "path", { points, style: { fillStyle: "green" }, data: { id: "zone" } }, 1);

        const hit = ht.hitTestFirst<{ id: string }>({ x: 2, y: 2 });
        expect(hit?.kind).toBe("path");
        expect(hit?.item.data?.id).toBe("zone");
        expect(ht.hitTestFirst({ x: 5, y: 5 })).toBeUndefined();
    });

    it("applies the item's fill rule on self-intersecting outlines", () => {
        // Pentagram: the center winds twice, so nonzero fills it and evenodd does not.
        const star = Array.from({ length: 5 }, (_, k) => {
            const angle = ((-90 + k * 144) * Math.PI) / 180;
            return { x: 2 * Math.cos(angle), y: 2 * Math.sin(angle) };
        });
        const nonzero = scaled();
        nonzero.register(handle(1), "path", { points: star, style: { fillStyle: "red" } }, 1);
        expect(nonzero.hitTestFirst({ x: 0, y: 0 })).toBeDefined();

        const evenodd = scaled();
        evenodd.register(handle(1), "path", { points: star, fillRule: "evenodd", style: { fillStyle: "red" } }, 1);
        expect(evenodd.hitTestFirst({ x: 0, y: 0 })).toBeUndefined();
        // The star tips are single-winding and hit under both rules
        expect(evenodd.hitTestFirst({ x: 0, y: -1.8 })).toBeDefined();
    });

    it("keeps hairline strokes tappable via the minimum tap width", () => {
        const ht = scaled();
        // No style: 1px hairline, but the hit test treats it as 8px wide
        ht.register(
            handle(1),
            "path",
            {
                points: [
                    { x: 0, y: 0 },
                    { x: 4, y: 0 },
                ],
            },
            1,
        );

        expect(ht.hitTestFirst({ x: 2, y: 0.09 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 2, y: 0.11 })).toBeUndefined();
    });

    it("expands the stroke threshold by world padding", () => {
        const ht = scaled();
        ht.register(
            handle(1),
            "path",
            {
                points: [
                    { x: 0, y: 0 },
                    { x: 4, y: 0 },
                ],
            },
            1,
        );

        expect(ht.hitTestFirst({ x: 2, y: 0.5 })).toBeUndefined();
        expect(ht.hitTestFirst({ x: 2, y: 0.5 }, { padding: 0.45 })).toBeDefined();
    });
});

describe("HitTester lines", () => {
    it("hits segments within half the stroke width and carries data", () => {
        const ht = new HitTester(() => 40);
        ht.register(handle(1), "line", [{ from: { x: 0, y: 0 }, to: { x: 3, y: 0 }, data: { id: "edge" } }], 1, {
            style: { strokeStyle: "blue", lineWidthPx: 8 },
        });

        const hit = ht.hitTestFirst<{ id: string }>({ x: 1.5, y: 0.05 });
        expect(hit?.kind).toBe("line");
        expect(hit?.item.data?.id).toBe("edge");
        expect(ht.hitTestFirst({ x: 1.5, y: 0.3 })).toBeUndefined();
    });

    it("per-item style overlays the call-level style for that item's hit width", () => {
        const ht = new HitTester(() => 40);
        ht.register(
            handle(1),
            "line",
            [
                { from: { x: 0, y: 0 }, to: { x: 3, y: 0 } },
                { from: { x: 0, y: 2 }, to: { x: 3, y: 2 }, style: { lineWidthPx: 24 } },
                // Color-only item style: the width still comes from the call level
                { from: { x: 0, y: 4 }, to: { x: 3, y: 4 }, style: { strokeStyle: "red" } },
            ],
            1,
            { style: { strokeStyle: "blue", lineWidthPx: 8 } },
        );

        // Call-level width 8px at scale 40 -> half 0.1 world
        expect(ht.hitTestFirst({ x: 1.5, y: 0.25 })).toBeUndefined();
        // Item width 24px -> half 0.3 world
        expect(ht.hitTestFirst({ x: 1.5, y: 2.25 })).toBeDefined();
        // Recolored item keeps the call-level hit width
        expect(ht.hitTestFirst({ x: 1.5, y: 4.25 })).toBeUndefined();
        expect(ht.hitTestFirst({ x: 1.5, y: 4.05 })).toBeDefined();
    });

    it("linear-scans large line/path entries instead of the anchor index", () => {
        const ht = new HitTester(() => 40);
        const items = Array.from({ length: 600 }, (_, i) => ({
            from: { x: i * 2, y: 0 },
            to: { x: i * 2, y: 1 },
        }));
        ht.register(handle(1), "line", items, 1);

        const hit = ht.hitTestFirst({ x: 1000, y: 0.5 });
        expect(hit).toBeDefined();
        expect(hit?.index).toBe(500);
    });
});

describe("HitTester rounded corners", () => {
    // Scale 40; cornerRadius 1 world unit -> the corner arc of the square
    // (0,0)-(4,0)-(4,4)-(0,4) at vertex (0,0) is centered at (1,1), r=1.
    const points = [
        { x: 0, y: 0 },
        { x: 4, y: 0 },
        { x: 4, y: 4 },
        { x: 0, y: 4 },
    ];

    it("misses the cut-off sharp-corner region of a rounded filled path", () => {
        const ht = new HitTester(() => 40);
        ht.register(handle(1), "path", { points, closed: true, style: { fillStyle: "red", cornerRadius: 1 } }, 1);

        // Inside the sharp square but outside the rounded outline
        expect(ht.hitTestFirst({ x: 0.08, y: 0.08 })).toBeUndefined();
        // Inside the rounded outline
        expect(ht.hitTestFirst({ x: 1, y: 1 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 2, y: 2 })).toBeDefined();
        // Edge midpoints are untouched by rounding
        expect(ht.hitTestFirst({ x: 2, y: 0.05 })).toBeDefined();
    });

    it("hits the arc itself on a rounded unfilled path, not the sharp corner", () => {
        const ht = new HitTester(() => 40);
        ht.register(
            handle(1),
            "path",
            { points, closed: true, style: { strokeStyle: "red", lineWidthPx: 8, cornerRadius: 1 } },
            1,
        );

        // The sharp vertex sits ~0.41 world units from the arc; the stroke
        // threshold is 0.1, so it no longer hits.
        expect(ht.hitTestFirst({ x: 0, y: 0 })).toBeUndefined();
        // A point on the arc (45deg around the corner center) hits.
        const onArc = { x: 1 - Math.SQRT1_2, y: 1 - Math.SQRT1_2 };
        expect(ht.hitTestFirst(onArc)).toBeDefined();
    });
});

describe("HitTester sizePx items", () => {
    it("hits a pixel-sized circle inside its scale-converted disc", () => {
        // 24px marker at scale 40 -> 0.6 world diameter, radius 0.3
        const ht = new HitTester(() => 40);
        ht.register(handle(1), "circle", { x: 5, y: 5, size: 2, sizePx: 24 }, 1);

        expect(ht.hitTestFirst({ x: 5.25, y: 5 })).toBeDefined();
        // Inside the world-size disc (size 2 -> r=1) but outside the sizePx disc
        expect(ht.hitTestFirst({ x: 5.6, y: 5 })).toBeUndefined();
    });

    it("grows the world hit box as the camera zooms out", () => {
        // Same 24px marker at scale 10 -> 2.4 world diameter, radius 1.2
        const ht = new HitTester(() => 10);
        ht.register(handle(1), "circle", { x: 5, y: 5, sizePx: 24 }, 1);

        expect(ht.hitTestFirst({ x: 6.1, y: 5 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 6.3, y: 5 })).toBeUndefined();
    });

    it("uses the sizePx box for images (aspect-fit included)", () => {
        const ht = new HitTester(() => 40);
        const wideImg = { width: 100, height: 50 };
        // 40px box at scale 40 -> 1 world unit; aspect 2 -> drawn 1 x 0.5
        ht.register(handle(1), "image", { x: 0, y: 0, size: 3, sizePx: 40, img: wideImg }, 1);

        expect(ht.hitTestFirst({ x: 0.45, y: 0 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 0, y: 0.3 })).toBeUndefined(); // above the fitted box
        expect(ht.hitTestFirst({ x: 1.2, y: 0 })).toBeUndefined(); // world-size box would reach here
    });

    it("ignores sizePx for static entries, matching the drawn geometry", () => {
        const ht = new HitTester(() => 40);
        ht.register(handle(1), "circle", { x: 5, y: 5, size: 2, sizePx: 24 }, 1, { ignoreSizePx: true });

        // Static caches draw the world size (r=1), not the 24px marker (r=0.3)
        expect(ht.hitTestFirst({ x: 5.6, y: 5 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 6.1, y: 5 })).toBeUndefined();
    });

    it("hits a pixel-sized rect inside its scale-converted box", () => {
        // 24px square at scale 40 -> 0.6 world, so the box spans [4.7, 5.3]
        const ht = new HitTester(() => 40);
        ht.register(handle(1), "rect", { x: 5, y: 5, size: 2, sizePx: 24 }, 1);

        expect(ht.hitTestFirst({ x: 5.25, y: 5 })).toBeDefined();
        // Inside the world-size box (size 2 -> [4, 6]) but outside the sizePx box
        expect(ht.hitTestFirst({ x: 5.6, y: 5 })).toBeUndefined();
    });

    it("lets widthPx and heightPx override sizePx per axis", () => {
        // 80x20 px at scale 40 -> 2 x 0.5 world
        const ht = new HitTester(() => 40);
        ht.register(handle(1), "rect", { x: 5, y: 5, sizePx: 24, widthPx: 80, heightPx: 20 }, 1);

        expect(ht.hitTestFirst({ x: 5.9, y: 5 })).toBeDefined();
        // The shared sizePx would have made this axis 0.6 world tall
        expect(ht.hitTestFirst({ x: 5, y: 5.4 })).toBeUndefined();
    });

    it("mixes a pixel width with a world height", () => {
        // widthPx 80 at scale 40 -> 2 world; height stays the world value 3
        const ht = new HitTester(() => 40);
        ht.register(handle(1), "rect", { x: 5, y: 5, widthPx: 80, height: 3 }, 1);

        expect(ht.hitTestFirst({ x: 5.9, y: 6.4 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 6.1, y: 5 })).toBeUndefined();
    });

    it("ignores rect pixel sizes for static entries, matching the drawn geometry", () => {
        const ht = new HitTester(() => 40);
        ht.register(handle(1), "rect", { x: 5, y: 5, size: 2, sizePx: 24 }, 1, { ignoreSizePx: true });

        // Static caches draw the world size ([4, 6]), not the 24px square
        expect(ht.hitTestFirst({ x: 5.9, y: 5 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 6.1, y: 5 })).toBeUndefined();
    });

    it("pads spatial-index queries by a rect's per-axis pixel size", () => {
        // Same setup as the circle case, but the extent comes from widthPx/
        // heightPx with no sizePx to fall back on.
        const ht = new HitTester(() => 5);
        const items = Array.from({ length: 600 }, (_, i) => ({ x: i * 20, y: 0, widthPx: 30, heightPx: 30 }));
        ht.register(handle(1), "rect", items, 1);

        const hit = ht.hitTestFirst({ x: 202.9, y: 0 });
        expect(hit).toBeDefined();
        expect(hit?.index).toBe(10);
        expect(ht.hitTestFirst({ x: 203.2, y: 0 })).toBeUndefined();
    });

    it("pads spatial-index queries by the scale-converted max sizePx", () => {
        // Zoomed far out: 30px markers at scale 5 span 6 world units, far
        // beyond the default anchor pad. 600 items forces the R-Tree path.
        const ht = new HitTester(() => 5);
        const items = Array.from({ length: 600 }, (_, i) => ({ x: i * 20, y: 0, sizePx: 30 }));
        ht.register(handle(1), "circle", items, 1);

        // 2.9 world units from the anchor at (200, 0): inside the 3-unit
        // radius but only reachable if the query pad accounts for sizePx.
        const hit = ht.hitTestFirst({ x: 202.9, y: 0 });
        expect(hit).toBeDefined();
        expect(hit?.index).toBe(10);
        expect(ht.hitTestFirst({ x: 203.2, y: 0 })).toBeUndefined();
    });
});

describe("HitTester command paths", () => {
    const scaled = () => new HitTester(() => 40);

    it.each([40, 60])("refreshes in-place command edits when re-registered at scale %s", (nextScale) => {
        let scale = 40;
        const ht = new HitTester(() => scale);
        const h = handle(1);
        const from = { type: "moveTo" as const, x: 0, y: 0 };
        const to = { type: "lineTo" as const, x: 2, y: 0 };
        const item: PathItem = { commands: [from, to], style: { lineWidthPx: 8 } };
        ht.register(h, "path", item, 1);
        expect(ht.hitTestFirst({ x: 1, y: 0 })?.item).toBe(item);

        // Keep both the PathItem and its commands array; the scale remains
        // within the old cache bucket, so zoom cannot hide stale geometry.
        from.y = 20;
        to.y = 20;
        scale = nextScale;
        ht.register(h, "path", item, 1);

        expect(ht.hitTest({ x: 1, y: 0 })).toHaveLength(0);
        expect(ht.hitTestFirst({ x: 1, y: 20 })).toMatchObject({ item, handle: h });
        expect(ht.hitTestRect({ minX: -1, minY: -1, maxX: 3, maxY: 1 })).toHaveLength(0);
        const region = { minX: -1, minY: 19, maxX: 3, maxY: 21 };
        expect(ht.hitTestRect(region)).toHaveLength(1);
        expect(ht.hitTestRect(region, { mode: "contain" })).toHaveLength(1);

        // Subsequent zooms still use the updated path and live pixel width.
        scale = 10;
        expect(ht.hitTestFirst({ x: 1, y: 20.3 })?.item).toBe(item);
        scale = 160;
        expect(ht.hitTestFirst({ x: 1, y: 20.3 })).toBeUndefined();
        expect(ht.hitTestFirst({ x: 1, y: 20 })?.item).toBe(item);
    });

    it("refreshes a shared item's geometry for every registration", () => {
        const ht = scaled();
        const low = handle(1);
        const high = handle(2);
        const item: PathItem = {
            commands: [{ type: "arc", x: 0, y: 0, radius: 2, startAngle: 0, endAngle: 360 }],
            style: { fillStyle: "red" },
        };
        ht.register(low, "path", item, 1);
        ht.register(high, "path", [item], 2);
        expect(ht.hitTestRect({ minX: -1, minY: -1, maxX: 1, maxY: 1 })).toHaveLength(2);

        item.commands = [{ type: "arc", x: 20, y: 0, radius: 2, startAngle: 0, endAngle: 360 }];
        ht.register(high, "path", [item], 2);

        expect(ht.hitTest({ x: 0, y: 0 })).toHaveLength(0);
        const hits = ht.hitTest({ x: 20, y: 0 });
        expect(hits.map((hit) => hit.handle)).toEqual([high, low]);
        expect(hits.every((hit) => hit.item === item)).toBe(true);
        const region = { minX: 17, minY: -3, maxX: 23, maxY: 3 };
        expect(ht.hitTestRect(region, { mode: "contain" }).map((hit) => hit.handle)).toEqual([high, low]);
    });

    it.each(["remove", "clearLayer", "clear"] as const)(
        "refreshes a reused path after %s and registration with a new handle",
        (cleanup) => {
            const ht = scaled();
            const first = handle(1);
            const item: PathItem = {
                commands: [
                    { type: "moveTo", x: 0, y: 0 },
                    { type: "lineTo", x: 2, y: 0 },
                ],
            };
            ht.register(first, "path", item, 1);
            expect(ht.hitTestFirst({ x: 1, y: 0 })?.item).toBe(item);
            if (cleanup === "remove") {
                ht.remove(first);
            } else if (cleanup === "clearLayer") {
                ht.clearLayer(1);
            } else {
                ht.clear();
            }
            item.commands = [
                { type: "moveTo", x: 0, y: 20 },
                { type: "lineTo", x: 2, y: 20 },
            ];
            const second = handle(1);
            ht.register(second, "path", item, 1);
            expect(ht.hitTest({ x: 1, y: 0 })).toHaveLength(0);
            expect(ht.hitTestFirst({ x: 1, y: 20 })).toMatchObject({ item, handle: second });
        },
    );

    // Donut: outer CW square, inner CCW square (opposite winding -> nonzero hole)
    const donut = [
        { type: "moveTo", x: 0, y: 0 },
        { type: "lineTo", x: 10, y: 0 },
        { type: "lineTo", x: 10, y: 10 },
        { type: "lineTo", x: 0, y: 10 },
        { type: "closePath" },
        { type: "moveTo", x: 3, y: 3 },
        { type: "lineTo", x: 3, y: 7 },
        { type: "lineTo", x: 7, y: 7 },
        { type: "lineTo", x: 7, y: 3 },
        { type: "closePath" },
    ] as const;

    it("punches a nonzero hole when the inner ring winds opposite", () => {
        const ht = scaled();
        ht.register(handle(1), "path", { commands: [...donut], style: { fillStyle: "red" } }, 1);

        expect(ht.hitTestFirst({ x: 1.5, y: 5 })).toBeDefined(); // ring band
        expect(ht.hitTestFirst({ x: 5, y: 5 })).toBeUndefined(); // hole center
        expect(ht.hitTestFirst({ x: 11, y: 5 })).toBeUndefined(); // outside
    });

    it("punches an evenodd hole regardless of winding direction", () => {
        // Inner ring wound the SAME direction as the outer
        const sameDir = [
            { type: "moveTo", x: 0, y: 0 },
            { type: "lineTo", x: 10, y: 0 },
            { type: "lineTo", x: 10, y: 10 },
            { type: "lineTo", x: 0, y: 10 },
            { type: "closePath" },
            { type: "moveTo", x: 3, y: 3 },
            { type: "lineTo", x: 7, y: 3 },
            { type: "lineTo", x: 7, y: 7 },
            { type: "lineTo", x: 3, y: 7 },
            { type: "closePath" },
        ] as const;
        const nonzero = scaled();
        nonzero.register(handle(1), "path", { commands: [...sameDir], style: { fillStyle: "red" } }, 1);
        expect(nonzero.hitTestFirst({ x: 5, y: 5 })).toBeDefined(); // nonzero: no hole

        const evenodd = scaled();
        evenodd.register(
            handle(1),
            "path",
            { commands: [...sameDir], fillRule: "evenodd", style: { fillStyle: "red" } },
            1,
        );
        expect(evenodd.hitTestFirst({ x: 5, y: 5 })).toBeUndefined(); // evenodd: hole
        expect(evenodd.hitTestFirst({ x: 1.5, y: 5 })).toBeDefined();
    });

    it("hits a filled circle drawn as an arc command on its interior", () => {
        const ht = scaled();
        ht.register(
            handle(1),
            "path",
            {
                commands: [{ type: "arc", x: 5, y: 5, radius: 3, startAngle: 0, endAngle: 360 }],
                style: { fillStyle: "red" },
            },
            1,
        );
        expect(ht.hitTestFirst({ x: 5, y: 5 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 7.8, y: 5 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 8.4, y: 5 })).toBeUndefined();
    });

    // Same contract the renderers paint by: a list with a negative arc radius
    // or a non-finite number is empty. Flattened as given, a negative radius
    // mirrored the slice through its center and hit the opposite quadrant.
    it.each([
        ["a negative arc radius", { radius: -3 }],
        ["a NaN arc center", { x: NaN }],
        ["an infinite arc angle", { endAngle: Infinity }],
    ])("never hits a path whose commands hold %s, point or marquee", (_case, arc) => {
        const ht = scaled();
        ht.register(
            handle(1),
            "path",
            {
                commands: [
                    { type: "moveTo", x: 5, y: 5 },
                    { type: "arc", x: 5, y: 5, radius: 3, startAngle: 0, endAngle: 90, ...arc },
                    { type: "closePath" },
                ],
                style: { fillStyle: "red", strokeStyle: "blue", lineWidthPx: 4 },
            },
            1,
        );

        for (const point of [
            { x: 6, y: 6 }, // inside the real slice
            { x: 4, y: 4 }, // inside its mirror image
            { x: 5, y: 5 }, // the center vertex
        ]) {
            expect(ht.hitTestFirst(point)).toBeUndefined();
        }
        expect(ht.hitTestRect({ minX: 0, maxX: 10, minY: 0, maxY: 10 })).toEqual([]);
    });

    it("hits an unfilled bezier on the stroke, tested against the flattened curve", () => {
        const ht = scaled();
        ht.register(
            handle(1),
            "path",
            {
                commands: [
                    { type: "moveTo", x: 0, y: 0 },
                    { type: "bezierCurveTo", cp1x: 0, cp1y: 4, cp2x: 8, cp2y: 4, x: 8, y: 0 },
                ],
                style: { strokeStyle: "red", lineWidthPx: 8 },
            },
            1,
        );
        // Curve apex is at y = 3 (cubic with both control ys at 4)
        expect(ht.hitTestFirst({ x: 4, y: 3 })).toBeDefined();
        // The straight chord between endpoints is NOT the curve
        expect(ht.hitTestFirst({ x: 4, y: 0 })).toBeUndefined();
        expect(ht.hitTestFirst({ x: 4, y: 3.5 })).toBeUndefined();
    });

    it("commands win when both commands and points are set", () => {
        const ht = scaled();
        ht.register(
            handle(1),
            "path",
            {
                commands: [
                    { type: "moveTo", x: 0, y: 0 },
                    { type: "lineTo", x: 2, y: 0 },
                ],
                points: [
                    { x: 20, y: 20 },
                    { x: 22, y: 20 },
                ],
            },
            1,
        );
        expect(ht.hitTestFirst({ x: 1, y: 0 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 21, y: 20 })).toBeUndefined();
    });
});

describe("HitTester rect queries", () => {
    it("intersect catches overlap, contain requires full enclosure", () => {
        const ht = new HitTester();
        ht.register(handle(1), "rect", { x: 2, y: 2, size: 1, data: { id: "a" } }, 1);
        // box spans [1.5, 2.5]^2

        expect(ht.hitTestRect({ minX: 2.4, minY: 2.4, maxX: 4, maxY: 4 })).toHaveLength(1);
        expect(ht.hitTestRect({ minX: 2.4, minY: 2.4, maxX: 4, maxY: 4 }, { mode: "contain" })).toHaveLength(0);
        expect(ht.hitTestRect({ minX: 1, minY: 1, maxX: 3, maxY: 3 }, { mode: "contain" })).toHaveLength(1);
        expect(ht.hitTestRect({ minX: 2.6, minY: 2.6, maxX: 4, maxY: 4 })).toHaveLength(0);
    });

    it("detects a query rect fully inside a big item", () => {
        const ht = new HitTester();
        ht.register(handle(1), "rect", { x: 5, y: 5, size: 10 }, 1);

        expect(ht.hitTestRect({ minX: 4.8, minY: 4.8, maxX: 5.2, maxY: 5.2 })).toHaveLength(1);
    });

    it("tests circles exactly, not by bounding box", () => {
        const ht = new HitTester();
        ht.register(handle(1), "circle", { x: 0, y: 0, size: 2 }, 1);
        // radius 1: the corner region near (0.9, 0.9) is inside the bbox but outside the disc

        expect(ht.hitTestRect({ minX: 0.8, minY: 0.8, maxX: 2, maxY: 2 })).toHaveLength(0);
        expect(ht.hitTestRect({ minX: 0.6, minY: 0.6, maxX: 2, maxY: 2 })).toHaveLength(1);
    });

    it("respects rotation on rect corners", () => {
        const ht = new HitTester();
        // size 1 at origin rotated 45°: reaches ±0.707 on the axes, not the (0.45, 0.45) corner
        ht.register(handle(1), "rect", { x: 0, y: 0, size: 1, rotate: 45 }, 1);

        expect(ht.hitTestRect({ minX: 0.6, minY: -0.05, maxX: 1, maxY: 0.05 })).toHaveLength(1);
        expect(ht.hitTestRect({ minX: 0.44, minY: 0.44, maxX: 1, maxY: 1 })).toHaveLength(0);
    });

    it("excludes holes: a rect inside a filled path's hole is a miss", () => {
        const ht = new HitTester(() => 40);
        ht.register(
            handle(1),
            "path",
            {
                commands: [
                    { type: "moveTo", x: 0, y: 0 },
                    { type: "lineTo", x: 10, y: 0 },
                    { type: "lineTo", x: 10, y: 10 },
                    { type: "lineTo", x: 0, y: 10 },
                    { type: "closePath" },
                    { type: "moveTo", x: 7, y: 3 },
                    { type: "lineTo", x: 3, y: 3 },
                    { type: "lineTo", x: 3, y: 7 },
                    { type: "lineTo", x: 7, y: 7 },
                    { type: "closePath" },
                ],
                style: { fillStyle: "red" },
            },
            1,
        );

        expect(ht.hitTestRect({ minX: 4, minY: 4, maxX: 6, maxY: 6 })).toHaveLength(0); // inside the hole
        expect(ht.hitTestRect({ minX: 0.5, minY: 4, maxX: 2, maxY: 6 })).toHaveLength(1); // in the band
        expect(ht.hitTestRect({ minX: 2, minY: 2, maxX: 8, maxY: 8 })).toHaveLength(1); // straddles the hole ring
    });

    it("handles lines and contain mode on them", () => {
        const ht = new HitTester();
        ht.register(handle(1), "line", { from: { x: 0, y: 0 }, to: { x: 4, y: 4 } }, 1);

        expect(ht.hitTestRect({ minX: 1, minY: 1, maxX: 3, maxY: 3 })).toHaveLength(1); // crosses through
        expect(ht.hitTestRect({ minX: 1, minY: 1, maxX: 3, maxY: 3 }, { mode: "contain" })).toHaveLength(0);
        expect(ht.hitTestRect({ minX: -1, minY: -1, maxX: 5, maxY: 5 }, { mode: "contain" })).toHaveLength(1);
        expect(ht.hitTestRect({ minX: 3, minY: 0, maxX: 4, maxY: 1 })).toHaveLength(0); // near but off the diagonal
    });

    it("selects a range out of a large indexed set", () => {
        const ht = new HitTester();
        const items = Array.from({ length: 600 }, (_, i) => ({ x: i * 2, y: 0, size: 1, data: { i } }));
        ht.register(handle(1), "circle", items, 1);

        const hits = ht.hitTestRect<{ i: number }>({ minX: 100, minY: -1, maxX: 110, maxY: 1 });
        expect(hits.map((h) => h.item.data?.i).sort((a, b) => a! - b!)).toEqual([50, 51, 52, 53, 54, 55]);
    });
});

describe("HitTester clipped registrations", () => {
    const CLIP = { minX: 0, maxX: 5, minY: 0, maxY: 5 };

    it("does not hit an item the clip cuts away", () => {
        const ht = new HitTester();
        ht.register(
            handle(1),
            "rect",
            [
                { x: 2, y: 2 },
                { x: 9, y: 2 },
            ],
            1,
            { clip: CLIP },
        );

        expect(ht.hitTestFirst({ x: 2, y: 2 })).toBeDefined();
        // Drawn nowhere, so clickable nowhere
        expect(ht.hitTestFirst({ x: 9, y: 2 })).toBeUndefined();
    });

    it("falls through to a registration below", () => {
        const ht = new HitTester();
        ht.register(handle(1), "rect", [{ x: 9, y: 2, data: "under" }], 1);
        ht.register(handle(2), "rect", [{ x: 9, y: 2, data: "clipped" }], 2, { clip: CLIP });

        expect(ht.hitTestFirst({ x: 9, y: 2 })?.item.data).toBe("under");
    });

    it("does not let padding reach outside the clip", () => {
        // padding grows an item's own tap target; a target that is not drawn
        // has nothing to grow
        const ht = new HitTester();
        ht.register(handle(1), "rect", [{ x: 9, y: 2 }], 1, { clip: CLIP });

        expect(ht.hitTestFirst({ x: 9, y: 2 }, { padding: 5 })).toBeUndefined();
    });

    it("narrows a marquee to the clipped region", () => {
        const ht = new HitTester();
        ht.register(
            handle(1),
            "rect",
            [
                { x: 2, y: 2 },
                { x: 9, y: 2 },
            ],
            1,
            { clip: CLIP },
        );

        // The marquee spans both items but only the visible one can be selected
        const hits = ht.hitTestRect({ minX: 0, maxX: 12, minY: 0, maxY: 4 });
        expect(hits).toHaveLength(1);
        expect(hits[0].index).toBe(0);
    });

    it("drops a marquee that misses the clip entirely", () => {
        const ht = new HitTester();
        ht.register(handle(1), "rect", [{ x: 9, y: 9 }], 1, { clip: CLIP });

        expect(ht.hitTestRect({ minX: 8, maxX: 12, minY: 8, maxY: 12 })).toEqual([]);
    });

    it("leaves unclipped registrations untouched", () => {
        const ht = new HitTester();
        ht.register(handle(1), "rect", [{ x: 9, y: 2 }], 1);

        expect(ht.hitTestFirst({ x: 9, y: 2 })).toBeDefined();
    });

    // Corners in any order, like hitTestRect's own rectangle: every renderer
    // paints an inverted clip as the sorted one, so hit testing must agree.
    it.each([
        ["both axes", { minX: 5, maxX: 0, minY: 5, maxY: 0 }],
        ["x only", { minX: 5, maxX: 0, minY: 0, maxY: 5 }],
        ["y only", { minX: 0, maxX: 5, minY: 5, maxY: 0 }],
    ])("treats a clip inverted on %s as the sorted rectangle", (_axes, clip) => {
        const ht = new HitTester();
        ht.register(
            handle(1),
            "rect",
            [
                { x: 2, y: 2 },
                { x: 9, y: 2 },
            ],
            1,
            { clip },
        );

        expect(ht.hitTestFirst({ x: 2, y: 2 })).toBeDefined();
        expect(ht.hitTestFirst({ x: 9, y: 2 })).toBeUndefined();
        const hits = ht.hitTestRect({ minX: 0, maxX: 12, minY: 0, maxY: 4 });
        expect(hits).toHaveLength(1);
        expect(hits[0].index).toBe(0);
    });
});
