import { Config } from "../modules/Config";
import { CoordinateTransformer } from "../modules/CoordinateTransformer";
import { ViewportState } from "../modules/ViewportState";
import {
    onClickCallback,
    onDrawCallback,
    onHoverCallback,
    onMouseDownCallback,
    onMouseLeaveCallback,
    onMouseUpCallback,
    onRightClickCallback,
    onWheelCallback,
    onZoomCallback,
} from "./callback";
import { Circle, DrawObject, ImageItem, Line, PathItem, PathStyle, Rect, Text } from "./draw-object";
import { CanvasTileEngineConfig } from "./config";
import type { DefaultImage, DefaultMount } from "./platform";
export type { ImageSource } from "./platform";
import type { ItemCollectionChange } from "../modules/ItemCollection";

export type Coords = {
    x: number;
    y: number;
};

export interface LineStyle {
    strokeStyle?: string;
    /**
     * Line thickness in world units; scales with zoom.
     * Ignored when {@link lineWidthPx} is set. Default: 1px hairline.
     */
    lineWidth?: number;
    /**
     * Line thickness in screen pixels, independent of zoom.
     * Takes precedence over {@link lineWidth}.
     */
    lineWidthPx?: number;
    /**
     * Dash pattern in world units (dashes are anchored to the world and scale
     * with zoom). Follows Canvas2D `setLineDash` semantics. Ignored when
     * {@link lineDashPx} is set. Omit for a solid line.
     */
    lineDash?: number[];
    /**
     * Dash pattern in screen pixels, independent of zoom.
     * Takes precedence over {@link lineDash}.
     */
    lineDashPx?: number[];
}

/**
 * Coordinate transform helpers handed to custom draw callbacks
 * (`addDrawFunction` / `onDraw`), so user code never re-derives the
 * `(world - topLeft) * scale` formula or the cell-center offset.
 */
export interface DrawTransform {
    /**
     * Item-space world coordinate → canvas pixel position. Integers are cell
     * centers (the same space item `x`/`y` live in), so `worldToScreen(k, k)`
     * is the pixel at the center of cell `k`.
     */
    worldToScreen(x: number, y: number): Coords;
    /**
     * Canvas pixel position → raw (corner-space) world coordinate — the same
     * space event payloads report as `coords.raw`.
     */
    screenToWorld(x: number, y: number): Coords;
}

export interface Bounds {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
}

/** Options for the engine's `fitBounds` method. */
export interface FitBoundsOptions {
    /**
     * Extra world-unit margin added on every side of the rectangle. Scales
     * with the content: 10x larger bounds need a 10x larger padding for the
     * same framing. Ignored when {@link paddingPx} is set. Default 0.
     */
    padding?: number;
    /**
     * Screen-pixel margin kept free on every side of the viewport,
     * independent of the content's world size — "20px of air" frames a
     * 3-cell selection and a 10k-cell board identically. Takes precedence
     * over {@link padding}. A value too large for the viewport is clamped so
     * the fit stays valid.
     */
    paddingPx?: number;
    /** Animation duration in ms (default 500). Use 0 for an instant jump. */
    durationMs?: number;
    /** Fired when the fit completes (synchronously when instant). */
    onComplete?: () => void;
}

/** What {@link CanvasTileEngine.fitBounds} did, so a caller can tell a real
 * fit from one the scale limits cut short. */
export interface FitBoundsResult {
    /** The scale the fit targets, after clamping to `minScale`/`maxScale`. */
    scale: number;
    /**
     * Whether the whole padded rectangle actually ends up visible.
     *
     * `false` only when `minScale` floors the fit: the area needs a smaller
     * scale than the configured minimum, so the view shows less than was
     * asked for. Clamping at `maxScale` still leaves the rectangle fully
     * visible (the view simply shows more around it), so that stays `true`.
     */
    fitted: boolean;
}

/**
 * What a DOM renderer's `exportCanvas` / `exportBlob` puts in the image.
 * Every field is optional; with none the image is the current view at one
 * image pixel per CSS pixel.
 */
export interface ExportImageOptions {
    /**
     * World rectangle to export, in the item space `fitBounds` takes, at the
     * current scale: the image is exactly this box, wherever the camera is and
     * whatever `config.bounds` allows. Pass `engine.getContentBounds()` to
     * export just what is drawn. Default: the current view.
     */
    bounds?: Bounds;
    /** World units of margin added around `bounds`. Default `0`; ignored without `bounds`. */
    padding?: number;
    /**
     * Which layers to paint: return `false` to leave a layer out, e.g.
     * `(layer) => layer >= 2` to drop a grid and a hover highlight below the
     * artwork. Default: every layer. `onDraw` is not on a layer and is skipped
     * whenever a filter is given.
     */
    layers?: (layer: number) => boolean;
    /** Image pixels per CSS pixel. Default `1`; use `window.devicePixelRatio` for a screen-sharp copy. */
    pixelRatio?: number;
    /**
     * Fill behind the drawing. Default: `config.backgroundColor`. Pass
     * `"transparent"` for a cutout of the drawn items (PNG or WebP only;
     * JPEG has no alpha).
     */
    backgroundColor?: string;
}

/** Narrows {@link CanvasTileEngine.getContentBounds} to some of the layers. */
export interface ContentBoundsOptions {
    /** Return `false` to leave a layer's items out. Default: every layer. */
    layers?: (layer: number) => boolean;
}

export interface ViewportBounds {
    left: number;
    top: number;
    width: number;
    height: number;
}

/**
 * Dependencies injected into a renderer's `init`.
 *
 * `TMount` is the platform-specific mount target the engine is constructed with.
 * It defaults to `HTMLDivElement` when the consumer includes DOM types, or
 * `unknown` otherwise. Non-DOM renderers (e.g. Node / Skia) parameterize it
 * with their own mount type, inferred from the renderer by the engine.
 */
export interface RendererDependencies<TMount = DefaultMount> {
    wrapper: TMount;
    camera: ICamera;
    viewport: ViewportState;
    config: Config;
    transformer: CoordinateTransformer;
}

export interface IRenderer<TMount = DefaultMount, TImage = DefaultImage> {
    // ─── Lifecycle ───
    init(deps: RendererDependencies<TMount>): void;
    render(): void;
    resize(width: number, height: number): void;
    /**
     * The engine forwards `durationMs` unchanged — reduced motion is applied
     * once, by whatever animates. A renderer that animates through the shared
     * `AnimationController` gets that for free by passing `deps.config` as the
     * controller's motion policy; a renderer that animates by other means must
     * consult `deps.config.getReducedMotion()` itself.
     */
    resizeWithAnimation(width: number, height: number, durationMs: number, onComplete?: () => void): void;
    destroy(): void;

    // ─── Draw API ───
    getDrawAPI(): IDrawAPI<TImage>;

    // ─── Image Loader ───
    getImageLoader(): IImageLoader<TImage>;

    // ─── Event Control ───
    setupEvents(): void;

    // ─── Event Callbacks ───
    onClick?: onClickCallback;
    onRightClick?: onRightClickCallback;
    onHover?: onHoverCallback;
    onMouseDown?: onMouseDownCallback;
    onMouseUp?: onMouseUpCallback;
    onMouseLeave?: onMouseLeaveCallback;
    onZoom?: onZoomCallback;
    onWheel?: onWheelCallback;
    onResize?: () => void;
    onCameraChange?: () => void;
    onDraw?: onDrawCallback;
}

export interface IDrawAPI<TImage = DefaultImage> {
    /**
     * Refresh a live collection registration after its stable items array has
     * changed. Implementations update only affected cached geometry/index
     * entries and preserve the draw handle and its paint order. Optional for
     * compatibility with custom renderers; collections require this method.
     */
    applyDrawChanges?(handle: DrawHandle, changes: readonly ItemCollectionChange<unknown>[]): void;
    addDrawFunction(
        fn: (ctx: unknown, coords: Coords, config: Required<CanvasTileEngineConfig>, transform: DrawTransform) => void,
        layer?: number,
        options?: RendererClipOptions,
    ): DrawHandle;
    drawRect(
        items: Rect | Rect[],
        layer?: number,
        options?: RendererDrawOptions<Rect, ShapeDecorationStyle>,
    ): DrawHandle;
    drawCircle(
        items: Circle | Circle[],
        layer?: number,
        options?: RendererDrawOptions<Circle, ShapeDecorationStyle>,
    ): DrawHandle;
    drawLine(
        items: Line | Line[],
        style?: LineStyle,
        layer?: number,
        options?: RendererDrawOptions<Line, LineDecorationStyle>,
    ): DrawHandle;
    drawText(
        items: Text | Text[],
        layer?: number,
        options?: RendererDrawOptions<Text, TextDecorationStyle>,
    ): DrawHandle;
    drawImage(
        items: ImageItem<TImage> | ImageItem<TImage>[],
        layer?: number,
        options?: RendererImageDrawOptions<TImage>,
    ): DrawHandle;
    /** Receives fully normalized items: the engine converts every accepted
     * `drawPath` input (including the legacy `Coords[]` forms) before
     * delegating, so renderers only implement the item form. */
    drawPath(
        items: PathItem[],
        layer?: number,
        options?: RendererDrawOptions<PathItem, PathDecorationStyle>,
    ): DrawHandle;
    /** Register a grid with a positive finite cellSize; otherwise throw RangeError synchronously. */
    drawGridLines(
        cellSize: number,
        style: { lineWidth: number; strokeStyle: string },
        layer?: number,
        options?: RendererClipOptions,
    ): DrawHandle;
    drawStaticRect(items: Rect[], cacheKey: string, layer?: number, options?: RendererClipOptions): DrawHandle;
    drawStaticCircle(items: Circle[], cacheKey: string, layer?: number, options?: RendererClipOptions): DrawHandle;
    drawStaticImage(
        items: ImageItem<TImage>[],
        cacheKey: string,
        layer?: number,
        options?: RendererClipOptions,
    ): DrawHandle;
    removeDrawHandle(handle: DrawHandle): void;
    clearLayer(layer: number): void;
    clearAll(): void;
    clearStaticCache(cacheKey?: string): void;
}

export interface DrawHandle {
    readonly id: symbol;
    readonly layer: number;
}

/**
 * Paint-time decoration callback. Runs for each item on every frame; the
 * returned fields overlay the item's own `style` for that frame only
 * (`undefined` leaves the item untouched). Because it runs at paint time it
 * reads external state live: mutate a selection set and call `render()` —
 * the items are never re-registered and the spatial index never rebuilds.
 *
 * Identify items through `item.data` (the same convention as `hitTest`
 * results); most items should return `undefined`.
 */
export type StyleOf<TItem, TStyle> = (item: TItem) => TStyle | undefined;

/**
 * Per-item visibility callback. Runs at paint time on every frame (and at
 * hit-query time for hit-tested kinds): return `false` to skip the item for
 * that frame — it is neither painted nor hit-testable; `true`/`undefined`
 * keeps it. Like {@link StyleOf} it reads external state live: mutate a
 * filter set and call `render()` — the items are never re-registered and
 * the spatial index never rebuilds.
 */
export type VisibleOf<TItem> = (item: TItem) => boolean | undefined;

/**
 * Per-item hit-test opt-out — the item-level counterpart of
 * {@link DrawOptions.hitTest}. Runs at hit-query time: return `false` to keep
 * the item out of `hitTest`/`hitTestFirst`/`hitTestRect` while it stays
 * painted (queries fall through to items below it); `true`/`undefined`
 * keeps it interactive. Items hidden by `visibleOf` never hit-test,
 * regardless of this callback. Reads external state live, like
 * {@link StyleOf}.
 */
export type InteractiveOf<TItem> = (item: TItem) => boolean | undefined;

/**
 * Paint-time options the engine threads into a renderer's `IDrawAPI` draw
 * methods. Only `styleOf` and `visibleOf` reach renderers — registration
 * concerns (`id`) and hit-test concerns (`interactiveOf`) are resolved in
 * the engine.
 */
export interface RendererDrawOptions<TItem, TStyle> extends RendererClipOptions {
    styleOf?: StyleOf<TItem, TStyle>;
    visibleOf?: VisibleOf<TItem>;
}

/**
 * The clip a renderer receives for any registration, including the kinds that
 * take no other paint-time options (grid lines, statics, custom draw
 * functions). Renderers apply it through their layer manager rather than
 * per primitive.
 */
export interface RendererClipOptions {
    /** World rectangle to confine the registration to; see {@link DrawOptions.clip}. */
    clip?: Bounds;
}

/**
 * Paint-time options for `drawImage` — images carry no `style`, so only
 * `visibleOf` reaches renderers.
 */
export interface RendererImageDrawOptions<TImage> extends RendererClipOptions {
    visibleOf?: VisibleOf<ImageItem<TImage>>;
}

/** Decoration fields for `Rect`/`Circle` — the full shape style (stroke width
 * does not feed shape hit testing, so nothing needs to be excluded). */
export type ShapeDecorationStyle = NonNullable<DrawObject["style"]>;

/** Decoration fields for `Text` — the full text style. */
export type TextDecorationStyle = NonNullable<Text["style"]>;

/**
 * Decoration fields for `Line`. Excludes `lineWidth`/`lineWidthPx`: a line's
 * hit-test area is derived from its stroke width at registration time, so a
 * paint-time decoration must not change it.
 */
export type LineDecorationStyle = Omit<LineStyle, "lineWidth" | "lineWidthPx">;

/**
 * Decoration fields for `PathItem`. Excludes stroke width and corner radius:
 * both feed hit-test geometry resolved at registration time, so a paint-time
 * decoration must not change them.
 */
export type PathDecorationStyle = Omit<PathStyle, "lineWidth" | "lineWidthPx" | "cornerRadius" | "cornerRadiusPx">;

/**
 * Options accepted by the engine draw helpers (`drawRect`, `drawCircle`, ...).
 */
export interface DrawOptions {
    /**
     * Stable identity for this registration. Calling any draw method again
     * with the same id atomically replaces the previous registration: the old
     * draw callback and its hit-test entries are removed (and, for static
     * draws, the offscreen cache is invalidated) before the new one is added.
     * Ids share a single namespace across draw kinds and layers; static draw
     * helpers use their `cacheKey` as the id. Without an id, every call adds
     * a new registration (remove with the returned handle or `clearLayer`).
     */
    id?: string;
    /**
     * Set to `false` to keep this registration out of hit testing — the
     * `pointer-events: none` of the draw API. Decorative content (floor
     * tiles, background images, zone overlays) declared once at registration
     * stops leaking into every `hitTest`/`hitTestFirst`/`hitTestRect` query,
     * and large decorative sets skip hit-registry bookkeeping entirely.
     * Default `true`. Text and custom draw functions never enter hit testing
     * regardless of this flag.
     */
    hitTest?: boolean;
    /**
     * Confine this registration to a world rectangle: nothing it draws paints
     * outside, and nothing outside hit-tests either.
     *
     * The rectangle is world (item) space, so it pans and zooms with the rest
     * of the scene — the same coordinates `fitBounds` and `itemsBounds` use
     * (cells 0..N-1 are `-0.5..N-0.5`). Not the raw pointer space that
     * `hitTest` and `hitTestRect` take, which is offset by half a cell.
     * That is the plot-area of a chart, the frame of a minimap inset, or any
     * "this layer belongs inside that box" region.
     *
     * Corners may come in any order, as with `hitTestRect`: an axis given
     * max-first is swapped. Every edge must be finite; `NaN` or `Infinity`
     * throws a `ConfigValidationError` before anything is registered
     * or replaced.
     *
     * Axis-aligned rectangles only. Arbitrary shapes would need a stencil
     * pass on WebGL, where the stencil buffer already belongs to path fills.
     */
    clip?: Bounds;
}

/** Options for the static draw helpers (`drawStaticRect`, ...). Their
 * `cacheKey` already plays the registration-id role, so only the hit-test
 * opt-out and the clip apply. */
export interface StaticDrawOptions {
    /** Set to `false` to keep this registration out of hit testing; see
     * {@link DrawOptions.hitTest}. */
    hitTest?: boolean;
    /** Confine the registration to a world rectangle; see {@link DrawOptions.clip}. */
    clip?: Bounds;
}

/** Options for {@link CanvasTileEngine.drawRect}. */
export interface RectDrawOptions<TData = unknown> extends DrawOptions {
    /** Paint-time decoration; see {@link StyleOf}. */
    styleOf?: StyleOf<Rect<TData>, ShapeDecorationStyle>;
    /** Per-item visibility; see {@link VisibleOf}. */
    visibleOf?: VisibleOf<Rect<TData>>;
    /** Per-item hit-test opt-out; see {@link InteractiveOf}. */
    interactiveOf?: InteractiveOf<Rect<TData>>;
}

/** Options for {@link CanvasTileEngine.drawCircle}. */
export interface CircleDrawOptions<TData = unknown> extends DrawOptions {
    /** Paint-time decoration; see {@link StyleOf}. */
    styleOf?: StyleOf<Circle<TData>, ShapeDecorationStyle>;
    /** Per-item visibility; see {@link VisibleOf}. */
    visibleOf?: VisibleOf<Circle<TData>>;
    /** Per-item hit-test opt-out; see {@link InteractiveOf}. */
    interactiveOf?: InteractiveOf<Circle<TData>>;
}

/** Options for {@link CanvasTileEngine.drawText}. Text never enters hit
 * testing, so there is no `interactiveOf`. */
export interface TextDrawOptions<TData = unknown> extends DrawOptions {
    /** Paint-time decoration; see {@link StyleOf}. */
    styleOf?: StyleOf<Text<TData>, TextDecorationStyle>;
    /** Per-item visibility; see {@link VisibleOf}. */
    visibleOf?: VisibleOf<Text<TData>>;
}

/**
 * Options for {@link CanvasTileEngine.drawLine}. `styleOf` overlays the
 * call-level `style` per item, which also makes it the way to give individual
 * lines their own color.
 */
export interface LineDrawOptions<TData = unknown> extends DrawOptions {
    /** Paint-time decoration; see {@link StyleOf}. */
    styleOf?: StyleOf<Line<TData>, LineDecorationStyle>;
    /** Per-item visibility; see {@link VisibleOf}. */
    visibleOf?: VisibleOf<Line<TData>>;
    /** Per-item hit-test opt-out; see {@link InteractiveOf}. */
    interactiveOf?: InteractiveOf<Line<TData>>;
}

/** Options for {@link CanvasTileEngine.drawImage}. Images carry no `style`,
 * so there is no `styleOf` — appearance changes go through item fields like
 * `opacity` (read live at paint time; mutate + `render()`). */
export interface ImageDrawOptions<TImage = unknown, TData = unknown> extends DrawOptions {
    /** Per-item visibility; see {@link VisibleOf}. */
    visibleOf?: VisibleOf<ImageItem<TImage, TData>>;
    /** Per-item hit-test opt-out; see {@link InteractiveOf}. */
    interactiveOf?: InteractiveOf<ImageItem<TImage, TData>>;
}

/** Options for {@link CanvasTileEngine.drawPath}. */
export interface PathDrawOptions<TData = unknown> extends DrawOptions {
    /**
     * Paint-time decoration; see {@link StyleOf}. Note: hit testing keeps the
     * registration-time semantics — decorating an unfilled path with a
     * `fillStyle` paints a fill but does not switch hit testing from
     * stroke to interior.
     */
    styleOf?: StyleOf<PathItem<TData>, PathDecorationStyle>;
    /** Per-item visibility; see {@link VisibleOf}. */
    visibleOf?: VisibleOf<PathItem<TData>>;
    /** Per-item hit-test opt-out; see {@link InteractiveOf}. */
    interactiveOf?: InteractiveOf<PathItem<TData>>;
}

/**
 * Platform-agnostic image loader interface.
 * Each renderer implements this with platform-specific image handling.
 */
export interface IImageLoader<TImage = DefaultImage> {
    /**
     * Load an image from URL, with caching.
     * @param src Image URL.
     * @param retry Retry count on failure.
     */
    load(src: string, retry?: number): Promise<TImage>;

    /**
     * Get a cached image without loading.
     */
    get(src: string): TImage | undefined;

    /**
     * Check if an image is already cached.
     */
    has(src: string): boolean;

    /**
     * Clear all cached images.
     */
    clear(): void;

    /**
     * Register a callback fired when a new image finishes loading.
     * @returns Unsubscribe function.
     */
    onLoad(cb: () => void): () => void;
}

export interface ICamera {
    readonly x: number;
    readonly y: number;
    readonly scale: number;

    pan(dx: number, dy: number): void;
    zoom(screenX: number, screenY: number, deltaY: number, bounds: ViewportBounds): void;
    /** Zoom around a screen point, optionally moving it to targetX/targetY in the same transform. */
    zoomByFactor(factor: number, centerX: number, centerY: number, targetX?: number, targetY?: number): void;
    setScale(scale: number): void;
    setScaleLimits(minScale: number, maxScale: number): void;
    setCenter(center: Coords, viewportWidth: number, viewportHeight: number): void;
    getCenter(viewportWidth: number, viewportHeight: number): Coords;
    /**
     * Put the top-left corner (`x`/`y`) at an exact position, clamped to the
     * bounds. Optional for custom cameras; the engine's own camera has it.
     */
    setTopLeft?(x: number, y: number): void;
    getVisibleBounds(viewportWidth: number, viewportHeight: number): Bounds;
    setBounds(bounds: Bounds): void;
    adjustForResize(dw: number, dh: number): void;
}

export * from "./callback";
export * from "./config";
export * from "./draw-object";
