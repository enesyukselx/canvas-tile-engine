import { Bounds, Circle, Coords, DrawHandle, ImageItem, Line, LineStyle, PathCommand, PathItem, Rect } from "../types";
import {
    distanceToPolyline,
    pointInRect,
    pointInRing,
    pointInRings,
    ringIntersectsRect,
    segmentIntersectsRect,
    type RectRegion,
} from "../utils/pathGeometry";
import { flattenPathCommands, type Subpath } from "../utils/flattenPath";
import { ARC_SEGMENT_LENGTH, roundedPolyline, roundedRing } from "../utils/pathFlatten";
import { overlayLineStyle, resolveCornerRadiusPx, resolveLineWidthPx } from "../utils/strokeStyle";
import { maxPxExtent, resolveBoxWorld, resolveSizeWorld } from "../utils/itemSize";
import { isFinitePoint } from "../utils/finitePoint";
import { pathItemBounds } from "../utils/itemBounds";
import { resolveOrigin, computeOriginOffset } from "../utils/origin";
import { normalizeClip } from "../utils/validateConfig";
import { SpatialIndex, type SpatialIndexToken } from "./SpatialIndex";
import type { ItemCollectionChange, ItemKey, ReadonlyItemCollection } from "./ItemCollection";

/** Primitive kinds that participate in hit testing. */
export type HitKind = "rect" | "circle" | "image" | "path" | "line";

/** A single hit returned by `hitTest`, ordered by visual priority. */
export type HitResult<TImage = unknown, TData = unknown> = {
    /** The original item object passed to the draw call. */
    item: Rect<TData> | Circle<TData> | ImageItem<TImage, TData> | PathItem<TData> | Line<TData>;
    /** Which primitive kind the item was drawn as. */
    kind: HitKind;
    /** Layer the item is drawn on. */
    layer: number;
    /** Handle of the draw call that registered the item. */
    handle: DrawHandle;
    /** Position of the item inside its draw call's items array. */
    index: number;
    /** Stable item key, present when the draw call uses an ItemCollection. */
    key?: ItemKey;
};

export type HitTestOptions = {
    /** Only test items drawn on this layer. */
    layer?: number;
    /**
     * Expand every item's hit geometry outward by this many world units -
     * generous touch targets around small markers without invisible helper
     * items. Negative values are treated as 0.
     */
    padding?: number;
    /**
     * Extra hit padding in screen pixels, independent of zoom. The engine
     * converts it with the current scale at query time and adds it to
     * `padding`. Negative values are treated as 0.
     */
    paddingPx?: number;
};

export type HitTestRectOptions = {
    /** Only test items drawn on this layer. */
    layer?: number;
    /**
     * `"intersect"` (default): any overlap with the rectangle counts.
     * `"contain"`: the item's full geometry must lie inside the rectangle —
     * the usual choice for marquee seat/unit selection.
     */
    mode?: "intersect" | "contain";
};

/** Union of item shapes a hit entry can hold. @internal */
export type HitItem = Rect | Circle | ImageItem<unknown> | PathItem | Line;
type BoxedItem = Rect | Circle | ImageItem<unknown>;

type HitEntry = {
    handle: DrawHandle;
    kind: HitKind;
    layer: number;
    items: HitItem[];
    /** Registration order; later registrations draw on top within a layer. */
    seq: number;
    /** Largest world-unit item size, for safe spatial query padding. */
    maxSize: number;
    /** Largest `sizePx`; its world extent depends on the scale at query time. */
    maxSizePx: number;
    /** Static draw calls replay at a recorded scale, so `sizePx` is ignored
     * for them — the hit box must match what is actually drawn. */
    ignoreSizePx?: boolean;
    /** World rectangle the registration is confined to, corners sorted at
     * registration. What is clipped away is not painted, so it must not
     * answer queries either. */
    clip?: Bounds;
    /** Call-level stroke style (line entries only; path items carry their
     * own). Per-item `Line.style` overlays it at test time. */
    style?: LineStyle;
    /** Per-item visibility, evaluated live at query time: an item whose
     * callback returns `false` is not painted, so it must not hit either. */
    visibleOf?: (item: HitItem) => boolean | undefined;
    /** Per-item hit-test opt-out, evaluated live at query time. A hidden
     * item (`visibleOf` false) never hits regardless of this callback. */
    interactiveOf?: (item: HitItem) => boolean | undefined;
    /** Lazy R-Tree over item anchors, built on the first query of a large entry. */
    index?: SpatialIndex<BoxedItem> | null;
    /** Item object -> position in `items`, built alongside the lazy index. */
    indexMap?: Map<HitItem, number>;
    /** Live collection metadata; its stable array is shared with `items`. */
    collection?: Pick<ReadonlyItemCollection<unknown>, "keyAt">;
    indexTokens?: Map<HitItem, SpatialIndexToken<BoxedItem>>;
    worldExtents?: ExtentTracker;
    pixelExtents?: ExtentTracker;
};

/** Count extents so removals and size reductions can shrink the query padding. */
class ExtentTracker {
    private counts = new Map<number, number>();
    max = 0;

    add(value: number): void {
        if (!(value > 0)) {
            return;
        }
        this.counts.set(value, (this.counts.get(value) ?? 0) + 1);
        this.max = Math.max(this.max, value);
    }

    remove(value: number): void {
        const count = this.counts.get(value);
        if (count === undefined) {
            return;
        }
        if (count > 1) {
            this.counts.set(value, count - 1);
        } else {
            this.counts.delete(value);
            if (value === this.max) {
                this.max = 0;
                for (const extent of this.counts.keys()) {
                    this.max = Math.max(this.max, extent);
                }
            }
        }
    }
}

function worldExtent(item: HitItem): number {
    const rect = item as Rect;
    return Math.max(rect.size ?? 1, rect.width ?? 0, rect.height ?? 0);
}

/**
 * A 0 x 0 box (zero size, or any negative/NaN extent) paints nothing on any
 * renderer, fill or border, so it never hits: padding has nothing to grow.
 */
function emptyBox(box: { w: number; h: number }): boolean {
    return !(box.w > 0) && !(box.h > 0);
}

/**
 * Positions must be finite: an item at `NaN` or ±Infinity, a line with such an
 * endpoint, or a `points` path with such a vertex paints nothing on any
 * renderer, so it never hits. Paths reuse `pathItemBounds`, the same check the
 * renderers skip a path on (command lists follow `pathCommandsBounds`).
 */
function finiteGeometry(item: HitItem, kind: HitKind): boolean {
    if (kind === "line") {
        const line = item as Line;
        return isFinitePoint(line.from) && isFinitePoint(line.to);
    }
    if (kind === "path") {
        return pathItemBounds(item as PathItem) !== null;
    }
    return isFinitePoint(item as BoxedItem);
}

// Same threshold the renderers use for culling: linear scan is faster below it.
const SPATIAL_INDEX_THRESHOLD = 500;

// Stroke hit tests treat the line as at least this wide (screen pixels), so
// hairline strokes stay tappable at any zoom without the caller needing
// `paddingPx` for the common case.
const MIN_STROKE_HIT_WIDTH_PX = 8;

/** Is a point inside a world rectangle (edges count)? */
function pointInBounds(bounds: Bounds, point: Coords): boolean {
    return point.x >= bounds.minX && point.x <= bounds.maxX && point.y >= bounds.minY && point.y <= bounds.maxY;
}

/** Overlap of two world rectangles, or `null` when they miss each other. */
function intersectBounds(a: RectRegion, b: Bounds): RectRegion | null {
    const minX = Math.max(a.minX, b.minX);
    const maxX = Math.min(a.maxX, b.maxX);
    const minY = Math.max(a.minY, b.minY);
    const maxY = Math.min(a.maxY, b.maxY);
    return minX > maxX || minY > maxY ? null : { minX, maxX, minY, maxY };
}

/**
 * Core-side registry answering "which item is under this world point?".
 *
 * Maintained by the engine's draw delegations, so no renderer participates.
 * Geometry mirrors the renderers' drawing math (origin anchoring, image
 * aspect fit, rotation) in world units. Like rendering itself, results
 * reflect item positions as of the draw call. Live collections deliver
 * incremental changes; ordinary arrays require re-registration after edits.
 *
 * Points are expected in ITEM space (integers are cell centers). Event
 * payloads report `coords.raw` in corner space - the cell of item `k` spans
 * `[k, k+1]` there - so the engine shifts by the cell-center offset before
 * calling in (see `CanvasTileEngine.rawToItemSpace`).
 *
 * Only `layer` and `padding` (world units) are read here; `paddingPx` is an
 * engine-level convenience that `CanvasTileEngine` converts with the current
 * scale and folds into `padding` before delegating (this module is
 * scale-unaware, like the rest of its geometry).
 * @internal
 */
export class HitTester {
    private entries = new Map<symbol, HitEntry>();
    private nextSeq = 0;

    /**
     * Live camera scale accessor. The registry's geometry is world-space and
     * scale-free, but screen-pixel style values (`lineWidthPx`, future
     * `sizePx`) must resolve against the current scale at query time.
     */
    constructor(private getScale: () => number = () => 1) {}

    register(
        handle: DrawHandle,
        kind: HitKind,
        items: HitItem | HitItem[],
        layer: number,
        opts?: {
            style?: LineStyle;
            ignoreSizePx?: boolean;
            clip?: Bounds;
            visibleOf?: (item: HitItem) => boolean | undefined;
            interactiveOf?: (item: HitItem) => boolean | undefined;
        },
    ): void {
        const list = Array.isArray(items) ? items : [items];
        let maxSize = 0;
        let maxSizePx = 0;
        if (kind === "path") {
            // Re-registration is the geometry update boundary, including
            // in-place command edits. Invalidate by item so every registration
            // sharing that object sees the refreshed geometry at the same scale.
            for (const item of list) {
                this.flattenCache.delete(item as PathItem);
            }
        } else if (kind !== "line") {
            for (const item of list) {
                const rect = item as Rect;
                const extent = Math.max(rect.size ?? 1, rect.width ?? 0, rect.height ?? 0);
                if (extent > maxSize) {
                    maxSize = extent;
                }
                // Rects carry per-axis pixel sizes on top of the shared one;
                // circles and images only have `sizePx`.
                const sizePx = maxPxExtent(rect);
                if (sizePx > maxSizePx) {
                    maxSizePx = sizePx;
                }
            }
        }
        this.entries.set(handle.id, {
            handle,
            kind,
            layer,
            items: list,
            seq: this.nextSeq++,
            maxSize,
            maxSizePx,
            ignoreSizePx: opts?.ignoreSizePx,
            // Corners in any order, like hitTestRect's own rectangle. The
            // engine has already sorted it; this keeps the registry correct
            // on its own.
            clip: normalizeClip(opts?.clip),
            style: opts?.style,
            visibleOf: opts?.visibleOf,
            interactiveOf: opts?.interactiveOf,
        });
    }

    /** Attach metadata after registration, without owning a second subscription. */
    attachCollection(handle: DrawHandle, collection: Pick<ReadonlyItemCollection<unknown>, "keyAt">): void {
        const entry = this.entries.get(handle.id);
        if (!entry) {
            return;
        }
        entry.collection = collection;
        if (entry.kind === "path" || entry.kind === "line") {
            return;
        }
        entry.worldExtents = new ExtentTracker();
        entry.pixelExtents = new ExtentTracker();
        for (const item of entry.items) {
            entry.worldExtents.add(worldExtent(item));
            entry.pixelExtents.add(maxPxExtent(item as Rect));
        }
    }

    /** Apply already-committed collection edits before the next render or query. */
    applyChanges(handle: DrawHandle, changes: readonly ItemCollectionChange<HitItem>[]): void {
        const entry = this.entries.get(handle.id);
        if (!entry?.collection) {
            return;
        }
        let removed = false;
        for (const change of changes) {
            const previous =
                change.type === "update" ? change.previous : change.type === "remove" ? change.item : undefined;
            const next = change.type === "remove" ? undefined : change.item;
            if (previous) {
                entry.worldExtents?.remove(worldExtent(previous));
                entry.pixelExtents?.remove(maxPxExtent(previous as Rect));
                if (entry.kind === "path") {
                    this.flattenCache.delete(previous as PathItem);
                }
            }
            if (next) {
                entry.worldExtents?.add(worldExtent(next));
                entry.pixelExtents?.add(maxPxExtent(next as Rect));
                if (entry.kind === "path") {
                    // An object may have been edited while it was unregistered,
                    // then inserted into a different collection registration.
                    this.flattenCache.delete(next as PathItem);
                }
            }
            if (entry.index && entry.indexTokens) {
                if (change.type === "insert") {
                    entry.indexTokens.set(change.item, entry.index.insert(change.item as BoxedItem));
                } else {
                    const token = entry.indexTokens.get(previous!);
                    if (token) {
                        entry.indexTokens.delete(previous!);
                        if (change.type === "update") {
                            entry.index.update(token, change.item as BoxedItem);
                            entry.indexTokens.set(change.item, token);
                        } else {
                            entry.index.remove(token);
                        }
                    }
                }
                if (previous) {
                    entry.indexMap!.delete(previous);
                }
                if (next) {
                    entry.indexMap!.set(next, change.index);
                }
            }
            removed ||= change.type === "remove";
        }
        // Dense array positions shift after removal, while the R-Tree's stable
        // paint order needs no rebuild. Do this once per notification batch.
        if (removed && entry.indexMap) {
            entry.indexMap = new Map(entry.items.map((item, index) => [item, index]));
        }
        if (entry.worldExtents && entry.pixelExtents) {
            entry.maxSize = entry.worldExtents.max;
            entry.maxSizePx = entry.pixelExtents.max;
        }
    }

    remove(handle: DrawHandle): void {
        this.entries.delete(handle.id);
    }

    clearLayer(layer: number): void {
        for (const [id, entry] of this.entries) {
            if (entry.layer === layer) {
                this.entries.delete(id);
            }
        }
    }

    clear(): void {
        this.entries.clear();
    }

    /** All items under `point` (world coords), highest visual priority first. */
    hitTest<TData = unknown>(point: Coords, opts?: HitTestOptions): HitResult<unknown, TData>[] {
        const results: Array<HitResult & { seq: number }> = [];
        const padding = Math.max(0, opts?.padding ?? 0);

        for (const entry of this.entries.values()) {
            if (opts?.layer !== undefined && entry.layer !== opts.layer) {
                continue;
            }

            // A clipped registration paints nothing outside its rectangle, so
            // a point outside it cannot hit — checked before any geometry.
            // `padding` deliberately does not widen the clip: it grows an
            // item's own tap target, and a target outside the clip is not
            // drawn at all.
            if (entry.clip && !pointInBounds(entry.clip, point)) {
                continue;
            }

            // Paths and lines have no single anchor point for the R-Tree;
            // they always linear-scan (typically few, geometry-heavy items).
            const indexable = entry.kind !== "path" && entry.kind !== "line";

            if (indexable && entry.items.length > SPATIAL_INDEX_THRESHOLD) {
                this.ensureIndex(entry);
                // The index stores anchor-centered boxes; origin modes shift the
                // drawn box by up to half a cell (or half the item size), so pad
                // the query enough to never miss an edge candidate. sizePx
                // extents are scale-dependent (they grow as the camera zooms
                // out), so they join the pad at query time, never cached.
                const sizePxPad = entry.ignoreSizePx ? 0 : entry.maxSizePx / this.getScale();
                const pad = 0.5 + entry.maxSize + sizePxPad + padding;
                const candidates = entry.index!.query(point.x - pad, point.y - pad, point.x + pad, point.y + pad);
                for (const item of candidates) {
                    if (!this.testItem(point, item, entry, padding)) {
                        continue;
                    }
                    results.push(this.resultFor(entry, item, entry.indexMap!.get(item)!));
                }
            } else {
                for (let i = 0; i < entry.items.length; i++) {
                    const item = entry.items[i];
                    if (!this.testItem(point, item, entry, padding)) {
                        continue;
                    }
                    results.push(this.resultFor(entry, item, i));
                }
            }
        }

        // Visual priority: higher layer first; within a layer, later
        // registration first; within a draw call, later item first.
        results.sort((a, b) => b.layer - a.layer || b.seq - a.seq || b.index - a.index);
        // TData is caller-asserted: the registry stores items as unknown-data.
        return results.map(({ seq: _seq, ...hit }) => hit) as HitResult<unknown, TData>[];
    }

    /** The topmost item under `point`, or undefined. */
    hitTestFirst<TData = unknown>(point: Coords, opts?: HitTestOptions): HitResult<unknown, TData> | undefined {
        return this.hitTest<TData>(point, opts)[0];
    }

    private ensureIndex(entry: HitEntry): void {
        if (entry.index !== undefined) {
            return;
        }
        // Only anchor-positioned kinds reach here (see `indexable` in hitTest).
        if (entry.collection) {
            entry.index = new SpatialIndex<BoxedItem>();
            const tokens = entry.index.load(entry.items as BoxedItem[]);
            entry.indexTokens = new Map(entry.items.map((item, i) => [item, tokens[i]]));
        } else {
            entry.index = SpatialIndex.fromArray(entry.items as BoxedItem[]);
        }
        entry.indexMap = new Map(entry.items.map((item, i) => [item, i]));
    }

    private resultFor(entry: HitEntry, item: HitItem, index: number): HitResult & { seq: number } {
        return {
            item,
            kind: entry.kind,
            layer: entry.layer,
            handle: entry.handle,
            index,
            seq: entry.seq,
            ...(entry.collection ? { key: entry.collection.keyAt(index) } : {}),
        };
    }

    /** World-space box the item is drawn into, mirroring the renderers' math. */
    private boxFor(
        item: BoxedItem,
        kind: HitKind,
        useSizePx: boolean,
    ): { left: number; top: number; w: number; h: number } {
        // Every anchored kind may be pixel-sized (pixels win over world units);
        // static entries stay world-sized because their cache replays at the
        // recorded scale. Resolved per query because a pixel-sized item's world
        // box changes with the camera scale. The shared resolvers also clamp
        // negative/NaN extents to an empty box, exactly as the renderers do.
        const scale = this.getScale();
        const size = resolveSizeWorld(item as Circle, scale, useSizePx);
        // Only rects support per-axis dimensions; circle stays size (diameter)
        // and image keeps its aspect-fit size box below.
        const box = kind === "rect" ? resolveBoxWorld(item as Rect, scale, useSizePx) : { width: size, height: size };
        const w = box.width;
        const h = box.height;
        const origin = resolveOrigin(item.origin);
        // World-unit call (renderers use px, cellSize = camera.scale); here a
        // cell is exactly 1 world unit, so cellSize = 1.
        const { x: left, y: top } = computeOriginOffset({ x: item.x, y: item.y }, w, h, origin, 1);

        if (kind !== "image") {
            return { left, top, w, h };
        }

        // Images are aspect-fit inside the size box (mirror of the draw path)
        const image = item as ImageItem<unknown>;
        const dims = this.imageDims(image);
        if (!dims) {
            return { left, top, w: size, h: size };
        }

        const aspect = dims.w / dims.h;
        let fitW = size;
        let fitH = size;
        if (aspect > 1) {
            fitH = size / aspect;
        } else {
            fitW = size * aspect;
        }

        return { left: left + (size - fitW) / 2, top: top + (size - fitH) / 2, w: fitW, h: fitH };
    }

    /** Source dimensions: the sprite frame when set, else the image itself. */
    private imageDims(item: ImageItem<unknown>): { w: number; h: number } | null {
        if (item.sprite) {
            return { w: item.sprite.w, h: item.sprite.h };
        }
        // Platform image handles differ: DOM/napi expose width/height as numbers,
        // Skia's SkImage exposes them as methods. Duck-type both.
        const img = item.img as { width?: number | (() => number); height?: number | (() => number) } | undefined;
        if (!img) {
            return null;
        }
        const w = typeof img.width === "function" ? img.width() : img.width;
        const h = typeof img.height === "function" ? img.height() : img.height;
        if (typeof w !== "number" || typeof h !== "number" || !w || !h) {
            return null;
        }
        return { w, h };
    }

    /**
     * Effective half stroke width in world units for stroke-distance tests.
     * Resolved against the live scale because widths may be screen-pixel
     * (`lineWidthPx`), with a minimum tap width so hairlines stay hittable.
     */
    private strokeHalfWorld(style: LineStyle | PathItem["style"]): number {
        const scale = this.getScale();
        const widthPx = Math.max(resolveLineWidthPx(style, scale), MIN_STROKE_HIT_WIDTH_PX);
        return widthPx / scale / 2;
    }

    /**
     * Filled paths (fillStyle set) hit on their interior under the item's
     * fill rule, treating the outline as implicitly closed like Canvas2D
     * `fill()`. All paths additionally hit within half the stroke width of
     * the outline, so unfilled paths are tappable on the stroke itself and
     * filled edges stay forgiving.
     */
    /**
     * Flattened-subpath cache for command paths, re-flattened when the
     * camera scale drifts beyond 2x of the cached bucket (the polyline's
     * deviation from the true curve stays far below hit tolerances inside
     * that window, and hover-frequency queries stay cheap). Registering a
     * path invalidates its cached geometry even if its object identity is reused.
     */
    private flattenCache = new WeakMap<PathItem, { scale: number; subpaths: Subpath[] }>();

    private commandSubpaths(item: PathItem & { commands: PathCommand[] }): Subpath[] {
        const scale = this.getScale();
        const cached = this.flattenCache.get(item);
        if (cached && scale >= cached.scale / 2 && scale <= cached.scale * 2) {
            return cached.subpaths;
        }
        const subpaths = flattenPathCommands(item.commands, ARC_SEGMENT_LENGTH / scale);
        this.flattenCache.set(item, { scale, subpaths });
        return subpaths;
    }

    /** Command paths: hit-test the same flattened geometry WebGL draws. */
    private testCommandPath(point: Coords, item: PathItem & { commands: PathCommand[] }, padding: number): boolean {
        const subpaths = this.commandSubpaths(item);
        if (subpaths.length === 0) {
            return false;
        }

        const filled = item.style?.fillStyle !== undefined;
        if (
            filled &&
            pointInRings(
                point,
                subpaths.map((sub) => sub.points),
                item.fillRule,
            )
        ) {
            return true;
        }

        const threshold = this.strokeHalfWorld(item.style) + padding;
        for (const sub of subpaths) {
            if (distanceToPolyline(point, sub.points, sub.closed) <= threshold) {
                return true;
            }
        }
        return false;
    }

    private testPath(point: Coords, item: PathItem, padding: number): boolean {
        if (item.commands !== undefined) {
            return this.testCommandPath(point, item as PathItem & { commands: PathCommand[] }, padding);
        }
        const points = item.points;
        if (!points || points.length < 2) {
            return false;
        }

        // Test against the same rounded outline the renderers draw: corner
        // radii resolve to screen pixels, so convert to world units with the
        // live scale and flatten at the renderers' sampling density.
        const scale = this.getScale();
        const radiusWorld = resolveCornerRadiusPx(item.style, scale) / scale;
        const outline =
            radiusWorld > 0
                ? item.closed === true
                    ? roundedRing(points, radiusWorld, ARC_SEGMENT_LENGTH / scale)
                    : roundedPolyline(points, radiusWorld, ARC_SEGMENT_LENGTH / scale)
                : points;

        const filled = item.style?.fillStyle !== undefined;
        if (filled && pointInRing(point, outline, item.fillRule)) {
            return true;
        }
        const closed = filled || item.closed === true;
        return distanceToPolyline(point, outline, closed) <= this.strokeHalfWorld(item.style) + padding;
    }

    private testLine(point: Coords, item: Line, style: LineStyle | undefined, padding: number): boolean {
        const threshold = this.strokeHalfWorld(style) + padding;
        return distanceToPolyline(point, [item.from, item.to], false) <= threshold;
    }

    /**
     * All items whose geometry intersects (default) or lies fully inside the
     * world rectangle, in the same visual-priority order as `hitTest`.
     * Region tests run on item GEOMETRY — stroke widths are not expanded
     * (unlike point tests, which must keep thin strokes tappable).
     */
    hitTestRect<TData = unknown>(rect: RectRegion, opts?: HitTestRectOptions): HitResult<unknown, TData>[] {
        const mode = opts?.mode ?? "intersect";
        const results: Array<HitResult & { seq: number }> = [];

        for (const entry of this.entries.values()) {
            if (opts?.layer !== undefined && entry.layer !== opts.layer) {
                continue;
            }

            // Marquee counterpart of the point check. A clipped registration
            // can only answer for the part of the query rect that overlaps its
            // rectangle, so the query is narrowed to that overlap rather than
            // the entry merely being skipped when it misses entirely — a
            // marquee half inside the clip must not select what is cut away.
            const region = entry.clip ? intersectBounds(rect, entry.clip) : rect;
            if (!region) {
                continue;
            }

            const indexable = entry.kind !== "path" && entry.kind !== "line";
            if (indexable && entry.items.length > SPATIAL_INDEX_THRESHOLD) {
                this.ensureIndex(entry);
                // Same conservative anchor padding as the point query.
                const pad = 0.5 + entry.maxSize + (entry.ignoreSizePx ? 0 : entry.maxSizePx / this.getScale());
                const candidates = entry.index!.query(
                    region.minX - pad,
                    region.minY - pad,
                    region.maxX + pad,
                    region.maxY + pad,
                );
                for (const item of candidates) {
                    if (!this.testItemRect(region, item, entry, mode)) {
                        continue;
                    }
                    results.push(this.resultFor(entry, item, entry.indexMap!.get(item)!));
                }
            } else {
                for (let i = 0; i < entry.items.length; i++) {
                    const item = entry.items[i];
                    if (!this.testItemRect(region, item, entry, mode)) {
                        continue;
                    }
                    results.push(this.resultFor(entry, item, i));
                }
            }
        }

        results.sort((a, b) => b.layer - a.layer || b.seq - a.seq || b.index - a.index);
        return results.map(({ seq: _seq, ...hit }) => hit) as HitResult<unknown, TData>[];
    }

    /** Corners of the drawn box in world space, rotation applied. */
    private boxCorners(item: BoxedItem, box: { left: number; top: number; w: number; h: number }): Coords[] {
        const corners = [
            { x: box.left, y: box.top },
            { x: box.left + box.w, y: box.top },
            { x: box.left + box.w, y: box.top + box.h },
            { x: box.left, y: box.top + box.h },
        ];
        const rotate = (item as Rect).rotate ?? 0;
        if (rotate === 0) {
            return corners;
        }
        const cx = box.left + box.w / 2;
        const cy = box.top + box.h / 2;
        const rad = (rotate * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        return corners.map((c) => ({
            x: cx + (c.x - cx) * cos - (c.y - cy) * sin,
            y: cy + (c.x - cx) * sin + (c.y - cy) * cos,
        }));
    }

    /** The path's world geometry as flattened subpaths (shared with testPath). */
    private pathSubpaths(item: PathItem): Subpath[] {
        if (item.commands !== undefined) {
            return this.commandSubpaths(item as PathItem & { commands: PathCommand[] });
        }
        const points = item.points;
        if (!points || points.length < 2) {
            return [];
        }
        const scale = this.getScale();
        const radiusWorld = resolveCornerRadiusPx(item.style, scale) / scale;
        const closed = item.closed === true;
        const outline =
            radiusWorld > 0
                ? closed
                    ? roundedRing(points, radiusWorld, ARC_SEGMENT_LENGTH / scale)
                    : roundedPolyline(points, radiusWorld, ARC_SEGMENT_LENGTH / scale)
                : points;
        return [{ points: outline, closed }];
    }

    /** Per-item gate shared by point and rect queries: hidden items never
     * hit (only `false` opts out — `undefined` means visible/interactive),
     * and neither do items with non-finite geometry, which no renderer paints. */
    private itemHittable(item: HitItem, entry: HitEntry): boolean {
        if (entry.visibleOf?.(item) === false || entry.interactiveOf?.(item) === false) {
            return false;
        }
        return finiteGeometry(item, entry.kind);
    }

    private testItemRect(rect: RectRegion, item: HitItem, entry: HitEntry, mode: "intersect" | "contain"): boolean {
        if (!this.itemHittable(item, entry)) {
            return false;
        }
        const kind = entry.kind;

        if (kind === "line") {
            const line = item as Line;
            if (mode === "contain") {
                return pointInRect(line.from, rect) && pointInRect(line.to, rect);
            }
            return segmentIntersectsRect(line.from, line.to, rect);
        }

        if (kind === "path") {
            const pathItem = item as PathItem;
            const subpaths = this.pathSubpaths(pathItem);
            if (subpaths.length === 0) {
                return false;
            }
            if (mode === "contain") {
                return subpaths.every((sub) => sub.points.every((p) => pointInRect(p, rect)));
            }
            const filled = pathItem.style?.fillStyle !== undefined;
            for (const sub of subpaths) {
                if (ringIntersectsRect(sub.points, rect, sub.closed || filled)) {
                    return true;
                }
            }
            // No outline touch: the rectangle may still sit fully inside a
            // filled region. A corner check via pointInRings respects holes —
            // a rectangle inside a hole is a miss.
            return (
                filled &&
                pointInRings(
                    { x: rect.minX, y: rect.minY },
                    subpaths.map((sub) => sub.points),
                    pathItem.fillRule,
                )
            );
        }

        const box = this.boxFor(item as BoxedItem, kind, !entry.ignoreSizePx);
        if (emptyBox(box)) {
            return false;
        }

        if (kind === "circle") {
            const cx = box.left + box.w / 2;
            const cy = box.top + box.h / 2;
            const r = box.w / 2;
            if (mode === "contain") {
                return cx - r >= rect.minX && cx + r <= rect.maxX && cy - r >= rect.minY && cy + r <= rect.maxY;
            }
            const dx = cx - Math.min(Math.max(cx, rect.minX), rect.maxX);
            const dy = cy - Math.min(Math.max(cy, rect.minY), rect.maxY);
            return dx * dx + dy * dy <= r * r;
        }

        // rect / image: the (possibly rotated) drawn box as a convex quad
        const corners = this.boxCorners(item as BoxedItem, box);
        if (mode === "contain") {
            return corners.every((c) => pointInRect(c, rect));
        }
        // Outline touch covers partial overlap and quad-inside-rect; the
        // remaining case is the rectangle fully inside the quad.
        return ringIntersectsRect(corners, rect) || pointInRing({ x: rect.minX, y: rect.minY }, corners);
    }

    private testItem(point: Coords, item: HitItem, entry: HitEntry, padding: number): boolean {
        if (!this.itemHittable(item, entry)) {
            return false;
        }
        const kind = entry.kind;
        if (kind === "path") {
            return this.testPath(point, item as PathItem, padding);
        }
        if (kind === "line") {
            // Per-item style overlays the call-level style field by field —
            // the same merge the renderers paint with — so an item with its
            // own lineWidth gets a matching hit threshold.
            const line = item as Line;
            return this.testLine(point, line, overlayLineStyle(entry.style, line.style), padding);
        }

        const box = this.boxFor(item as BoxedItem, kind, !entry.ignoreSizePx);
        if (emptyBox(box)) {
            return false;
        }

        if (kind === "circle") {
            const cx = box.left + box.w / 2;
            const cy = box.top + box.h / 2;
            const r = box.w / 2 + padding;
            const dx = point.x - cx;
            const dy = point.y - cy;
            return dx * dx + dy * dy <= r * r;
        }

        let px = point.x;
        let py = point.y;

        // Rects and images rotate around the box center; inverse-rotate the point
        const rotate = (item as Rect).rotate ?? 0;
        if (rotate !== 0) {
            const cx = box.left + box.w / 2;
            const cy = box.top + box.h / 2;
            const rad = (-rotate * Math.PI) / 180;
            const cos = Math.cos(rad);
            const sin = Math.sin(rad);
            const dx = point.x - cx;
            const dy = point.y - cy;
            px = cx + dx * cos - dy * sin;
            py = cy + dx * sin + dy * cos;
        }

        // Padding expands the box in the item's own (rotated) frame, so the
        // inverse-rotated point comparison above keeps working unchanged.
        return (
            px >= box.left - padding &&
            px <= box.left + box.w + padding &&
            py >= box.top - padding &&
            py <= box.top + box.h + padding
        );
    }
}
