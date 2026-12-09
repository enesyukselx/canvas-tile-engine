import {
    CanvasTileEngineConfig,
    Circle,
    CoordinateTransformer,
    Coords,
    DEFAULT_VALUES,
    DrawHandle,
    ICamera,
    IDrawAPI,
    ImageItem,
    ImageSource,
    Line,
    PathItem,
    Rect,
    SpriteRect,
    Text,
    resolveLineWidthPx,
    resolveBoxPx,
    isFinitePoint,
    isGradient,
    normalizeStops,
    gradientAxisPx,
    paintKey,
    resolveSizeWorld,
    resolveLineDashPx,
    overlayLineStyle,
    resolveRadiusPx,
    resolveCornerRadiusPx,
    resolveOrigin,
    computeOriginOffset,
    traceRoundedPath,
    traceCommands,
    pathItemBounds,
    DrawTransform,
} from "@canvas-tile-engine/core";
import type {
    ItemCollectionChange,
    AnchoredItem,
    Bounds,
    Paint,
    PaintBox,
    RendererClipOptions,
    LineStyle,
    LineDecorationStyle,
    PathDecorationStyle,
    RendererDrawOptions,
    RendererImageDrawOptions,
    ShapeDecorationStyle,
    TextDecorationStyle,
} from "@canvas-tile-engine/core";
import { DrawCallback, DrawContext, Layer } from "../scene/Layer";
import { DrawChanges } from "../scene/DrawChanges";
import { getViewportBounds } from "../geometry/culling";
import { gridLineStep } from "../geometry/gridStep";
import {
    boxPaintBounds,
    boxPixelPadding,
    intersectsBounds,
    linePaintBounds,
    PaintedCuller,
    pathPaintBounds,
    textPaintBounds,
} from "../geometry/paintedBounds";
import {
    staticCacheBounds,
    staticRectPaintBounds,
    staticCirclePaintBounds,
    staticImagePaintBounds,
} from "../geometry/staticBounds";
import { applyLineWidth } from "./applyLineWidth";
import { CanvasTextBounds } from "./CanvasTextBounds";
import type { Canvas2DContextLike, CanvasGradientLike, CanvasImageSourceLike, OffscreenCanvasFactory } from "./types";

/**
 * Map a screen point into the local frame of a shape rotated by `rotation`
 * about (`cx`, `cy`) — the inverse of the transform the context is under while
 * a rotated item paints. Only world-unit gradients need it: their axis is
 * projected in screen space, but it has to be handed to `createLinearGradient`
 * in the space the fill actually happens in.
 */
function unrotate(point: Coords, cx: number, cy: number, rotation: number): Coords {
    const dx = point.x - cx;
    const dy = point.y - cy;
    const cos = Math.cos(-rotation);
    const sin = Math.sin(-rotation);
    return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
}

/** What a gradient that paints nothing resolves to: transparent black. */
const TRANSPARENT_FILL = "rgba(0, 0, 0, 0)";

// Conservative max dimension, in physical (backing-store) pixels, for an
// offscreen static cache (browser limits often 16384 or 32767).
const MAX_STATIC_CANVAS_DIMENSION = 16384;

// Physical pixel budget for a HiDPI cache (iOS Safari's canvas area limit,
// 4096^2). Only lowers the ratio, never below 1, so 1x caches are unaffected.
const MAX_STATIC_CANVAS_AREA = 16_777_216;

// A static layer's pre-rendered offscreen canvas, plus the world bounds,
// camera scale, and pixel ratio it was rendered at, which the blit needs to
// map it to screen. The bitmap holds `scale * pixelRatio` pixels per world unit.
// `requestedRatio` is the renderer's ratio at recording time (`pixelRatio` may
// be lower when the caps forced it down); `rerecord` renders the same items
// again, without storing the result under the cache key.
interface StaticCache<TCanvas> {
    canvas: TCanvas;
    worldBounds: { minX: number; minY: number; maxX: number; maxY: number };
    scale: number;
    pixelRatio: number;
    requestedRatio: number;
    rerecord: () => StaticCache<TCanvas> | null;
}

/** Grow `bounds` outwards to whole pixels of a `raster` (pixels per world unit) grid. */
function snapOutward(bounds: Bounds, raster: number): Bounds {
    return {
        minX: Math.floor(bounds.minX * raster) / raster,
        minY: Math.floor(bounds.minY * raster) / raster,
        maxX: Math.ceil(bounds.maxX * raster) / raster,
        maxY: Math.ceil(bounds.maxY * raster) / raster,
    };
}

/**
 * The Canvas2D drawing pipeline (culling, spatial index, origin, rotation,
 * static caching) shared by the browser Canvas2D renderer and the headless
 * server renderer, generic over the platform's context, image, and offscreen
 * canvas types.
 * @internal
 */
export class CanvasDraw<
    TContext extends Canvas2DContextLike<TImage | TCanvas>,
    TImage extends CanvasImageSourceLike,
    TCanvas extends CanvasImageSourceLike,
> implements IDrawAPI<TImage> {
    private drawChanges = new DrawChanges();

    /** Transform helpers handed to custom draw callbacks. */
    private drawTransform: DrawTransform = {
        worldToScreen: (x, y) => this.transformer.worldToScreen(x, y),
        screenToWorld: (x, y) => this.transformer.screenToWorld(x, y),
    };
    private staticCaches = new Map<string, StaticCache<TCanvas>>();
    private warnedStaticCacheDisabled = false;
    private textBounds = new CanvasTextBounds();

    /**
     * @param createOffscreen Offscreen canvas factory for static caching, or
     * `null` when the platform has no offscreen surface (static draws then
     * fall back to dynamic drawing).
     * @param pixelRatio Physical pixels per CSS pixel of the visible canvas
     * (the browser's devicePixelRatio, the server's `pixelRatio`). Static
     * caches read it at registration and render at that resolution, so the
     * blit copies 1:1 instead of upscaling a CSS-resolution bitmap. Defaults
     * to 1.
     */
    constructor(
        private layers: Layer<DrawContext<TContext>>,
        private transformer: CoordinateTransformer,
        private camera: ICamera,
        private createOffscreen: OffscreenCanvasFactory<TContext, TCanvas> | null,
        private pixelRatio: () => number = () => 1,
    ) {}

    /**
     * Register a generic draw callback; receives raw context, current coords, and config.
     * @param fn Callback invoked during render.
     * @param layer Layer order (lower draws first).
     */
    /**
     * Register a layer callback, forwarding the registration's clip. Every
     * draw method funnels through here so a new draw kind cannot forget it.
     */
    private register(
        layer: number,
        options: RendererClipOptions | undefined,
        fn: DrawCallback<DrawContext<TContext>>,
    ): DrawHandle {
        return this.layers.add(layer, fn, options?.clip);
    }

    /** Update the caches belonging to an existing collection registration. */
    applyDrawChanges(handle: DrawHandle, changes: readonly ItemCollectionChange<unknown>[]): void {
        this.drawChanges.apply(handle, changes);
    }

    addDrawFunction(
        fn: (ctx: TContext, coords: Coords, config: Required<CanvasTileEngineConfig>, transform: DrawTransform) => void,
        layer: number = 1,
        options?: RendererClipOptions,
    ): DrawHandle {
        return this.register(layer, options, ({ ctx, config, topLeft }) => {
            fn(ctx, topLeft, config, this.drawTransform);
        });
    }

    drawRect(
        items: Array<Rect> | Rect,
        layer: number = 1,
        options?: RendererDrawOptions<Rect, ShapeDecorationStyle>,
    ): DrawHandle {
        const list = Array.isArray(items) ? items : [items];
        const styleOf = options?.styleOf;
        const visibleOf = options?.visibleOf;

        const culler = new PaintedCuller(
            list,
            (item, scale) => boxPaintBounds(item, scale, item.style),
            !!styleOf,
            (item) => boxPixelPadding(item, item.style),
        );

        const handle = this.register(layer, options, ({ ctx, config, topLeft }) => {
            const bounds = getViewportBounds(topLeft, config);
            const visibleItems = culler.query(bounds, this.camera.scale);

            ctx.save();
            let lastFillStyle: string | CanvasGradientLike | undefined;
            let lastStrokeStyle: string | undefined;
            const gradients = new Map<string, CanvasGradientLike>();

            for (const item of visibleItems) {
                if (visibleOf?.(item) === false) {
                    continue;
                }
                // Pixel sizes win over world units, resolved against the live scale
                const { width: pxW, height: pxH } = resolveBoxPx(item, this.camera.scale);
                const origin = resolveOrigin(item.origin);
                const deco = styleOf?.(item);
                const style = deco ? { ...item.style, ...deco } : item.style;

                if (!intersectsBounds(bounds, boxPaintBounds(item, this.camera.scale, style))) {
                    continue;
                }

                const pos = this.transformer.worldToScreen(item.x, item.y);
                const { x: drawX, y: drawY } = computeOriginOffset(pos, pxW, pxH, origin, this.camera.scale);

                const rotationDeg = item.rotate ?? 0;
                const rotation = rotationDeg * (Math.PI / 180);

                // Inside the rotated transform the box is centered on the
                // origin, so a gradient rotates with its shape; a world-unit
                // axis is projected and then un-rotated into the same frame.
                const rotated = rotationDeg !== 0;
                const box: PaintBox = rotated
                    ? { x: -pxW / 2, y: -pxH / 2, width: pxW, height: pxH }
                    : { x: drawX, y: drawY, width: pxW, height: pxH };
                const toScreen = rotated
                    ? (wx: number, wy: number) =>
                          unrotate(this.transformer.worldToScreen(wx, wy), drawX + pxW / 2, drawY + pxH / 2, rotation)
                    : undefined;

                // Only update style when changed (reduces state changes)
                const fill =
                    style?.fillStyle !== undefined
                        ? this.toFillStyle(ctx, style.fillStyle, box, gradients, toScreen)
                        : undefined;
                if (fill !== undefined && fill !== lastFillStyle) {
                    ctx.fillStyle = fill;
                    lastFillStyle = fill;
                }
                if (style?.strokeStyle && style.strokeStyle !== lastStrokeStyle) {
                    ctx.strokeStyle = style.strokeStyle;
                    lastStrokeStyle = style.strokeStyle;
                }

                const radius = resolveRadiusPx(item.radius, this.camera.scale);

                if (rotated) {
                    const centerX = drawX + pxW / 2;
                    const centerY = drawY + pxH / 2;
                    ctx.save();
                    ctx.translate(centerX, centerY);
                    ctx.rotate(rotation);
                    ctx.beginPath();
                    if (radius && ctx.roundRect) {
                        ctx.roundRect(-pxW / 2, -pxH / 2, pxW, pxH, radius);
                    } else {
                        ctx.rect(-pxW / 2, -pxH / 2, pxW, pxH);
                    }
                    this.fillStrokePath(ctx, style, this.camera.scale);
                    ctx.restore();
                } else {
                    ctx.beginPath();
                    if (radius && ctx.roundRect) {
                        ctx.roundRect(drawX, drawY, pxW, pxH, radius);
                    } else {
                        ctx.rect(drawX, drawY, pxW, pxH);
                    }
                    this.fillStrokePath(ctx, style, this.camera.scale);
                }
            }
            ctx.restore();
        });
        this.drawChanges.add(handle, culler.applyChanges.bind(culler));
        return handle;
    }

    drawLine(
        items: Array<Line> | Line,
        style?: LineStyle,
        layer: number = 1,
        options?: RendererDrawOptions<Line, LineDecorationStyle>,
    ): DrawHandle {
        const list = Array.isArray(items) ? items : [items];
        const styleOf = options?.styleOf;
        const visibleOf = options?.visibleOf;

        return this.register(layer, options, ({ ctx, config, topLeft }) => {
            const bounds = getViewportBounds(topLeft, config);
            ctx.save();
            const baseStroke = style?.strokeStyle ?? "#000000";
            ctx.strokeStyle = baseStroke;

            const baseWidthPx = resolveLineWidthPx(style, this.camera.scale);
            const resetAlpha = applyLineWidth(ctx, baseWidthPx);
            const baseDash = resolveLineDashPx(style, this.camera.scale);
            if (baseDash) {
                ctx.setLineDash(baseDash);
            }

            // Contiguous batching keeps the array's paint order (later items
            // draw on top): runs on the shared batch style share one stroke;
            // an item with its own `style` or a styleOf decoration flushes
            // the open run, strokes on its own with the merged style, and
            // the next run starts fresh.
            let open = false;
            const flush = () => {
                if (!open) {
                    return;
                }
                ctx.stroke();
                open = false;
            };

            for (const item of list) {
                if (visibleOf?.(item) === false) {
                    continue;
                }
                if (!intersectsBounds(bounds, linePaintBounds(item, this.camera.scale, style))) {
                    continue;
                }

                const a = this.transformer.worldToScreen(item.from.x, item.from.y);
                const b = this.transformer.worldToScreen(item.to.x, item.to.y);

                const deco = styleOf?.(item);
                if (deco || item.style) {
                    flush();
                    // Width resolves from the registration-time layers only
                    // (call style + item.style) — the same layers hit testing
                    // reads — so a width smuggled past the decoration types
                    // (JS callers, non-literal returns) can never desync the
                    // painted stroke from the hit corridor. Color and dash
                    // take the full merge including the decoration.
                    const registration = overlayLineStyle(style, item.style);
                    const merged = overlayLineStyle(registration, deco);
                    ctx.strokeStyle = merged.strokeStyle ?? "#000000";
                    ctx.setLineDash(resolveLineDashPx(merged, this.camera.scale) ?? []);
                    // Clear the batch's sub-pixel alpha before applying the
                    // item width so the two cannot compound.
                    resetAlpha();
                    const resetItemAlpha = applyLineWidth(ctx, resolveLineWidthPx(registration, this.camera.scale));
                    ctx.beginPath();
                    ctx.moveTo(a.x, a.y);
                    ctx.lineTo(b.x, b.y);
                    ctx.stroke();
                    resetItemAlpha();
                    applyLineWidth(ctx, baseWidthPx);
                    ctx.strokeStyle = baseStroke;
                    ctx.setLineDash(baseDash ?? []);
                    continue;
                }

                if (!open) {
                    ctx.beginPath();
                    open = true;
                }
                ctx.moveTo(a.x, a.y);
                ctx.lineTo(b.x, b.y);
            }
            flush();

            resetAlpha?.();
            ctx.restore();
        });
    }

    drawCircle(
        items: Array<Circle> | Circle,
        layer: number = 1,
        options?: RendererDrawOptions<Circle, ShapeDecorationStyle>,
    ): DrawHandle {
        const list = Array.isArray(items) ? items : [items];
        const styleOf = options?.styleOf;
        const visibleOf = options?.visibleOf;

        const culler = new PaintedCuller(
            list,
            (item, scale) => boxPaintBounds(item, scale, item.style, false),
            !!styleOf,
            (item) => boxPixelPadding(item, item.style),
        );

        const handle = this.register(layer, options, ({ ctx, config, topLeft }) => {
            const bounds = getViewportBounds(topLeft, config);
            const visibleItems = culler.query(bounds, this.camera.scale);

            ctx.save();
            let lastFillStyle: string | CanvasGradientLike | undefined;
            let lastStrokeStyle: string | undefined;
            const gradients = new Map<string, CanvasGradientLike>();

            for (const item of visibleItems) {
                if (visibleOf?.(item) === false) {
                    continue;
                }
                // sizePx wins over size, resolved against the live scale
                const sizeWorld = resolveSizeWorld(item, this.camera.scale);
                const origin = resolveOrigin(item.origin);
                const deco = styleOf?.(item);
                const style = deco ? { ...item.style, ...deco } : item.style;

                if (!intersectsBounds(bounds, boxPaintBounds(item, this.camera.scale, style, false))) {
                    continue;
                }

                const pos = this.transformer.worldToScreen(item.x, item.y);
                const pxSize = sizeWorld * this.camera.scale;
                const radius = pxSize / 2;
                // Browsers throw IndexSizeError from arc() on a negative radius,
                // aborting the whole frame. The resolver already clamps sizes;
                // this keeps arc() unreachable without a positive radius, and a
                // zero-radius circle paints nothing on any renderer anyway.
                if (!(radius > 0)) {
                    continue;
                }
                const { x: drawX, y: drawY } = computeOriginOffset(pos, pxSize, pxSize, origin, this.camera.scale);

                // Only update style when changed
                const fill =
                    style?.fillStyle !== undefined
                        ? this.toFillStyle(
                              ctx,
                              style.fillStyle,
                              { x: drawX, y: drawY, width: pxSize, height: pxSize },
                              gradients,
                          )
                        : undefined;
                if (fill !== undefined && fill !== lastFillStyle) {
                    ctx.fillStyle = fill;
                    lastFillStyle = fill;
                }
                if (style?.strokeStyle && style.strokeStyle !== lastStrokeStyle) {
                    ctx.strokeStyle = style.strokeStyle;
                    lastStrokeStyle = style.strokeStyle;
                }

                ctx.beginPath();
                ctx.arc(drawX + radius, drawY + radius, radius, 0, Math.PI * 2);
                this.fillStrokePath(ctx, style, this.camera.scale);
            }
            ctx.restore();
        });
        this.drawChanges.add(handle, culler.applyChanges.bind(culler));
        return handle;
    }

    drawText(
        items: Array<Text> | Text,
        layer: number = 2,
        options?: RendererDrawOptions<Text, TextDecorationStyle>,
    ): DrawHandle {
        // Re-registration also refreshes metrics after platform font changes
        // on hosts without a font-loading event source (e.g. server canvas).
        this.textBounds.clear();
        const list = Array.isArray(items) ? items : [items];
        const styleOf = options?.styleOf;
        const visibleOf = options?.visibleOf;

        let culler: PaintedCuller<Text> | undefined;
        let measuringContext: TContext;

        const handle = this.register(layer, options, ({ ctx, config, topLeft }) => {
            const bounds = getViewportBounds(topLeft, config);
            measuringContext = ctx;
            culler ??= new PaintedCuller(
                list,
                (item, scale) =>
                    textPaintBounds(item, scale, this.textBounds.measure(measuringContext, item, item.style, scale)),
                !!styleOf,
            );
            const visibleItems = culler.query(bounds, this.camera.scale, this.textBounds.getRevision(ctx));

            ctx.save();

            for (const item of visibleItems) {
                if (visibleOf?.(item) === false) {
                    continue;
                }
                const size = item.size ?? 1;
                const deco = styleOf?.(item);
                const style = deco ? { ...item.style, ...deco } : item.style;

                if (
                    !intersectsBounds(
                        bounds,
                        textPaintBounds(
                            item,
                            this.camera.scale,
                            this.textBounds.measure(ctx, item, style, this.camera.scale),
                        ),
                    )
                ) {
                    continue;
                }

                const pxSize = item.fontPx ?? size * this.camera.scale;
                const family = style?.fontFamily ?? "sans-serif";
                // Weight is omitted entirely when unset: the CSS font shorthand
                // resets every unlisted property, so an explicit "normal" would
                // be a behavior change for callers who never asked for one.
                ctx.font =
                    style?.fontWeight !== undefined
                        ? `${style.fontWeight} ${pxSize}px ${family}`
                        : `${pxSize}px ${family}`;

                // Resolve every item, including after a styleOf override, so
                // text never inherits the frame background or a previous label.
                ctx.fillStyle = style?.fillStyle ?? "#000000";
                ctx.textAlign = style?.textAlign ?? "center";
                ctx.textBaseline = style?.textBaseline ?? "middle";

                const pos = this.transformer.worldToScreen(item.x, item.y);

                const rotationDeg = item.rotate ?? 0;
                if (rotationDeg !== 0) {
                    const rotation = rotationDeg * (Math.PI / 180);
                    ctx.save();
                    ctx.translate(pos.x, pos.y);
                    ctx.rotate(rotation);
                    ctx.fillText(item.text, 0, 0);
                    ctx.restore();
                } else {
                    ctx.fillText(item.text, pos.x, pos.y);
                }
            }
            ctx.restore();
        });
        this.drawChanges.add(handle, (changes: readonly ItemCollectionChange<Text>[]) => culler?.applyChanges(changes));
        return handle;
    }

    drawPath(
        items: PathItem[],
        layer: number = 1,
        options?: RendererDrawOptions<PathItem, PathDecorationStyle>,
    ): DrawHandle {
        const styleOf = options?.styleOf;
        const visibleOf = options?.visibleOf;
        // Identity-keyed bounds survive insertion/removal; immutable collection
        // updates invalidate only the replaced item.
        const itemBounds = new WeakMap(items.map((item) => [item, pathItemBounds(item)] as const));

        const handle = this.register(layer, options, ({ ctx, config, topLeft }) => {
            const viewport = getViewportBounds(topLeft, config);
            const gradients = new Map<string, CanvasGradientLike>();
            for (let n = 0; n < items.length; n++) {
                const item = items[n];
                if (!itemBounds.has(item)) {
                    itemBounds.set(item, pathItemBounds(item));
                }
                const bounds = itemBounds.get(item);
                if (!bounds || visibleOf?.(item) === false) {
                    continue;
                }

                if (!intersectsBounds(viewport, pathPaintBounds(bounds, item.style, this.camera.scale))) {
                    continue;
                }

                const deco = styleOf?.(item);
                const style = deco ? { ...item.style, ...deco } : item.style;
                const filled = style?.fillStyle !== undefined;

                ctx.save();
                ctx.beginPath();
                if (item.commands !== undefined) {
                    // Free-form commands replay natively (curves stay curves);
                    // degrees→radians and world→screen convert in core so all
                    // renderers trace identical geometry.
                    traceCommands(
                        ctx,
                        item.commands,
                        (x, y) => this.transformer.worldToScreen(x, y),
                        this.camera.scale,
                    );
                } else {
                    const pts = item.points!.map((p) => this.transformer.worldToScreen(p.x, p.y));
                    // Corner radius from item.style: registration-time only (see
                    // the stroke-width note below).
                    traceRoundedPath(
                        ctx,
                        pts,
                        item.closed === true,
                        resolveCornerRadiusPx(item.style, this.camera.scale),
                    );
                }

                if (filled) {
                    // A path's box is its conservative box on screen (every
                    // vertex and control point, plus each arc's full circle),
                    // so a box-unit gradient spans it the way it spans a rect.
                    // Curves and partial arcs can sit well inside it.
                    const topLeftPx = this.transformer.worldToScreen(bounds.minX, bounds.minY);
                    const bottomRightPx = this.transformer.worldToScreen(bounds.maxX, bounds.maxY);
                    ctx.fillStyle = this.toFillStyle(
                        ctx,
                        style!.fillStyle!,
                        {
                            x: topLeftPx.x,
                            y: topLeftPx.y,
                            width: bottomRightPx.x - topLeftPx.x,
                            height: bottomRightPx.y - topLeftPx.y,
                        },
                        gradients,
                    );
                    ctx.fill(item.fillRule ?? "nonzero");
                }
                // A fill-only item draws no outline; everything else strokes
                // (defaulting to a hairline, matching the legacy behavior).
                if (style?.strokeStyle !== undefined || !filled) {
                    if (style?.strokeStyle) {
                        ctx.strokeStyle = style.strokeStyle;
                    }
                    // Stroke width from item.style, not the decorated merge:
                    // hit testing reads the registration-time style, and the
                    // decoration types' width exclusion is only type-level —
                    // a smuggled width must not desync paint from hit.
                    const resetAlpha = applyLineWidth(ctx, resolveLineWidthPx(item.style, this.camera.scale));
                    const dash = resolveLineDashPx(style, this.camera.scale);
                    if (dash) {
                        ctx.setLineDash(dash);
                    }
                    ctx.stroke();
                    resetAlpha?.();
                }
                ctx.restore();
            }
        });
        this.drawChanges.add(handle, (changes: readonly ItemCollectionChange<PathItem>[]) => {
            for (const change of changes) {
                itemBounds.delete(change.item);
                if (change.type === "update") {
                    itemBounds.delete(change.previous);
                }
            }
        });
        return handle;
    }

    /**
     * Draw an image, optionally cropped to a spritesheet source rectangle.
     */
    private blitImage(
        ctx: TContext,
        source: ImageSource<TImage>,
        sprite: SpriteRect | undefined,
        dx: number,
        dy: number,
        dw: number,
        dh: number,
        opacity: number = 1,
    ) {
        // ImageSource only widens TImage to what the same platform's context
        // draws (a browser canvas or ImageBitmap next to HTMLImageElement).
        const img = source as TImage;
        if (opacity !== 1) {
            ctx.globalAlpha = opacity;
        }
        if (sprite) {
            ctx.drawImage(img, sprite.x, sprite.y, sprite.w, sprite.h, dx, dy, dw, dh);
        } else {
            ctx.drawImage(img, dx, dy, dw, dh);
        }
        if (opacity !== 1) {
            ctx.globalAlpha = 1;
        }
    }

    drawImage(
        items: Array<ImageItem<TImage>> | ImageItem<TImage>,
        layer: number = 1,
        options?: RendererImageDrawOptions<TImage>,
    ): DrawHandle {
        const list = Array.isArray(items) ? items : [items];
        const visibleOf = options?.visibleOf;

        const culler = new PaintedCuller(
            list,
            (item, scale) => boxPaintBounds(item, scale),
            false,
            (item) => boxPixelPadding(item),
        );

        const handle = this.register(layer, options, ({ ctx, config, topLeft }) => {
            const bounds = getViewportBounds(topLeft, config);
            const visibleItems = culler.query(bounds, this.camera.scale);

            for (const item of visibleItems) {
                if (visibleOf?.(item) === false) {
                    continue;
                }
                // sizePx wins over size, resolved against the live scale
                const sizeWorld = resolveSizeWorld(item, this.camera.scale);
                const origin = resolveOrigin(item.origin);

                if (!intersectsBounds(bounds, boxPaintBounds(item, this.camera.scale))) {
                    continue;
                }

                const pos = this.transformer.worldToScreen(item.x, item.y);
                const pxSize = sizeWorld * this.camera.scale;

                // preserve aspect (of the sprite frame when one is set)
                const srcW = item.sprite?.w ?? item.img.width;
                const srcH = item.sprite?.h ?? item.img.height;
                const aspect = srcW / srcH;

                let drawW = pxSize;
                let drawH = pxSize;

                if (aspect > 1) {
                    drawH = pxSize / aspect;
                } else {
                    drawW = pxSize * aspect;
                }

                // origin SELF/CELL
                const { x: baseX, y: baseY } = computeOriginOffset(pos, pxSize, pxSize, origin, this.camera.scale);

                const offsetX = baseX + (pxSize - drawW) / 2;
                const offsetY = baseY + (pxSize - drawH) / 2;

                const rotationDeg = item.rotate ?? 0;
                const rotation = rotationDeg * (Math.PI / 180);
                const flipX = item.flipX === true;
                const flipY = item.flipY === true;

                const opacity = item.opacity ?? 1;

                if (rotationDeg !== 0 || flipX || flipY) {
                    const centerX = offsetX + drawW / 2;
                    const centerY = offsetY + drawH / 2;
                    ctx.save();
                    ctx.translate(centerX, centerY);
                    if (rotationDeg !== 0) {
                        ctx.rotate(rotation);
                    }
                    // Innermost transform: the image is mirrored first, then
                    // the mirrored image rotates.
                    if (flipX || flipY) {
                        ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
                    }
                    this.blitImage(ctx, item.img, item.sprite, -drawW / 2, -drawH / 2, drawW, drawH, opacity);
                    ctx.restore();
                } else {
                    this.blitImage(ctx, item.img, item.sprite, offsetX, offsetY, drawW, drawH, opacity);
                }
            }
        });
        this.drawChanges.add(handle, culler.applyChanges.bind(culler));
        return handle;
    }

    drawGridLines(
        cellSize: number,
        style: { strokeStyle: string; lineWidth: number },
        layer: number = 0,
        options?: RendererClipOptions,
    ): DrawHandle {
        if (!Number.isFinite(cellSize) || cellSize <= 0) {
            throw new RangeError("[CanvasTileEngine] cellSize must be a positive finite number");
        }
        return this.register(layer, options, ({ ctx, config, topLeft }) => {
            const viewW = config.size.width / config.scale;
            const viewH = config.size.height / config.scale;

            // Zoomed far out, keep only every 2nd/4th/... line so the count
            // stays bounded by the viewport size instead of growing with 1/scale.
            const step = gridLineStep(cellSize, config.scale);

            const startX = Math.floor(topLeft.x / step) * step - DEFAULT_VALUES.CELL_CENTER_OFFSET;
            const endX = Math.ceil((topLeft.x + viewW) / step) * step - DEFAULT_VALUES.CELL_CENTER_OFFSET;
            const startY = Math.floor(topLeft.y / step) * step - DEFAULT_VALUES.CELL_CENTER_OFFSET;
            const endY = Math.ceil((topLeft.y + viewH) / step) * step - DEFAULT_VALUES.CELL_CENTER_OFFSET;

            ctx.save();

            ctx.strokeStyle = style.strokeStyle;
            const resetAlpha = applyLineWidth(ctx, style.lineWidth);

            ctx.beginPath();

            for (let x = startX; x <= endX; x += step) {
                const p1 = this.transformer.worldToScreen(x, startY);
                const p2 = this.transformer.worldToScreen(x, endY);
                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y);
            }

            for (let y = startY; y <= endY; y += step) {
                const p1 = this.transformer.worldToScreen(startX, y);
                const p2 = this.transformer.worldToScreen(endX, y);
                ctx.moveTo(p1.x, p1.y);
                ctx.lineTo(p2.x, p2.y);
            }

            ctx.stroke();
            resetAlpha();
            ctx.restore();
        });
    }

    /**
     * Turn a {@link Paint} into something `ctx.fillStyle` accepts: a color
     * string passes through, a gradient becomes a context-bound
     * `CanvasGradient`.
     *
     * `box` is the item's drawn box in the coordinate space that is in effect
     * at fill time — local coordinates inside a rotated transform, screen
     * coordinates otherwise — because that is the space the gradient's own
     * endpoints are read in. `toScreen` projects world coordinates into that
     * same space, and is only consulted for `units: "world"`.
     *
     * `perFrame` is a memo scoped to one frame of one draw call. It exists for
     * world-unit gradients, whose axis does not depend on the box and so
     * resolves identically for every item in the batch; box-unit gradients
     * move with their item and legitimately miss. Gradients are cheap objects
     * and a static scene only paints on demand, so nothing is cached beyond
     * the frame.
     */
    private toFillStyle(
        ctx: TContext,
        paint: Paint,
        box: PaintBox,
        perFrame: Map<string, CanvasGradientLike>,
        toScreen: (x: number, y: number) => Coords = (x, y) => this.transformer.worldToScreen(x, y),
    ): string | CanvasGradientLike {
        if (!isGradient(paint)) {
            return paint;
        }

        // A browser paints a gradient with no stops as transparent black;
        // @napi-rs/canvas throws at fill time instead, aborting the render.
        // Hand both the transparent fill the browser would paint. Only the
        // fill is affected: strokes and outlines draw as usual.
        if (paint.stops.length === 0) {
            return TRANSPARENT_FILL;
        }

        // A zero-length axis paints nothing either, per the Canvas2D spec,
        // and a browser honors that. @napi-rs/canvas paints the last stop
        // flat instead (Skia's degenerate-gradient fallback).
        const axis = gradientAxisPx(paint, box, toScreen);
        if (axis.x0 === axis.x1 && axis.y0 === axis.y1) {
            return TRANSPARENT_FILL;
        }

        const key = `${paintKey(paint)}|${axis.x0},${axis.y0},${axis.x1},${axis.y1}`;
        const memoized = perFrame.get(key);
        if (memoized) {
            return memoized;
        }

        const gradient = ctx.createLinearGradient(axis.x0, axis.y0, axis.x1, axis.y1);
        for (const stop of normalizeStops(paint.stops)) {
            gradient.addColorStop(stop.offset, stop.color);
        }
        perFrame.set(key, gradient);
        return gradient;
    }

    /**
     * Fill and/or stroke the current path based on the item's style.
     * Stroke width resolves through the world/px unit convention (world
     * `lineWidth` scales with `scale`, `lineWidthPx` stays fixed); the width
     * is applied per stroke so the sub-pixel alpha fallback only affects the
     * stroke, never the fill or neighboring items.
     */
    private fillStrokePath(
        ctx: TContext,
        style:
            | {
                  fillStyle?: Paint;
                  strokeStyle?: string;
                  lineWidth?: number;
                  lineWidthPx?: number;
                  lineDash?: number[];
                  lineDashPx?: number[];
              }
            | undefined,
        scale: number,
    ) {
        if (style?.fillStyle) {
            ctx.fill();
        }
        if (style?.strokeStyle) {
            const resetAlpha = applyLineWidth(ctx, resolveLineWidthPx(style, scale));
            const dash = resolveLineDashPx(style, scale);
            if (dash) {
                ctx.setLineDash(dash);
            }
            ctx.stroke();
            if (dash) {
                ctx.setLineDash([]);
            }
            resetAlpha();
        }
    }

    /**
     * Render `items` into a new offscreen canvas for a `drawStatic*`
     * registration and store it under `cacheKey`, replacing any earlier entry.
     *
     * Contract: every call renders afresh, at the camera scale and pixel
     * ratio active at registration: the bitmap holds `scale * pixelRatio`
     * physical pixels per world unit, so at the recorded zoom it lands 1:1 on
     * the visible canvas's backing store. The ratio is lowered (never below
     * 1) when the bitmap would exceed the per-side or area cap. The layer
     * captures the returned cache and blits it every frame, scaling the
     * bitmap on zoom; it re-records only when the renderer's pixel ratio
     * changes (browser zoom, another monitor), at the then-current scale. To
     * show new items or styles, or a sharp bitmap at a new zoom, register
     * again (through the engine, reusing the `cacheKey` replaces the old
     * registration). `clearStaticCache` only drops the stored reference.
     */
    private createStaticCache<
        T extends AnchoredItem & {
            radius?: number | number[];
            origin?: { mode?: "cell" | "self"; x?: number; y?: number };
        },
    >(
        items: T[],
        cacheKey: string,
        boundsOf: (item: T, scale: number) => Bounds | null,
        renderFn: (
            ctx: TContext,
            item: T,
            x: number,
            y: number,
            pxW: number,
            pxH: number,
            /** World -> cache pixels, the cache-space counterpart of `worldToScreen`. */
            toCacheSpace: (wx: number, wy: number) => Coords,
        ) => void,
        /** Resets `renderFn`'s per-pass memo; every recording starts on a fresh context. */
        resetPass?: () => void,
        store = true,
    ): StaticCache<TCanvas> | null {
        if (!this.createOffscreen) {
            if (!this.warnedStaticCacheDisabled) {
                console.warn("[CanvasDraw] Static cache disabled: OffscreenCanvas not available.");
                this.warnedStaticCacheDisabled = true;
            }
            return null;
        }

        const renderScale = this.camera.scale;
        const requestedRatio = this.currentPixelRatio();
        let box = staticCacheBounds(items, renderScale, boundsOf, requestedRatio);
        if (!box) {
            return null;
        }

        // Lower the ratio (never below 1) until the bitmap fits the per-side
        // and area caps, so a cache that fits at 1x stays a cache on HiDPI
        // instead of dropping to per-frame dynamic drawing. The 2 px margin
        // and the 1% area headroom absorb the outward re-snap below (the area
        // cap only binds for caches over a thousand px a side).
        const cssWidth = (box.maxX - box.minX) * renderScale;
        const cssHeight = (box.maxY - box.minY) * renderScale;
        const fit = Math.min(
            (MAX_STATIC_CANVAS_DIMENSION - 2) / cssWidth,
            (MAX_STATIC_CANVAS_DIMENSION - 2) / cssHeight,
            Math.sqrt((MAX_STATIC_CANVAS_AREA * 0.99) / (cssWidth * cssHeight)),
        );
        const pixelRatio = Math.min(requestedRatio, Math.max(1, fit));
        if (pixelRatio !== requestedRatio) {
            box = snapOutward(box, renderScale * pixelRatio);
        }

        const { minX, minY, maxX, maxY } = box;

        const worldWidth = maxX - minX;
        const worldHeight = maxY - minY;

        // Physical (backing-store) size. Bounds already snap outwards to
        // integer physical pixels, so rounding only drops float noise.
        const canvasWidth = Math.round(worldWidth * renderScale * pixelRatio);
        const canvasHeight = Math.round(worldHeight * renderScale * pixelRatio);

        // Still too large at ratio 1: draw dynamically, as before HiDPI support.
        if (canvasWidth > MAX_STATIC_CANVAS_DIMENSION || canvasHeight > MAX_STATIC_CANVAS_DIMENSION) {
            if (!this.warnedStaticCacheDisabled) {
                console.warn(
                    `Static cache disabled: offscreen canvas too large (${canvasWidth}x${canvasHeight} physical px at pixel ratio ${pixelRatio}).`,
                );
                this.warnedStaticCacheDisabled = true;
            }
            return null;
        }

        const offscreen = this.createOffscreen(canvasWidth, canvasHeight);

        if (!offscreen) {
            if (!this.warnedStaticCacheDisabled) {
                console.warn("[CanvasDraw] Static cache disabled: 2D context unavailable.");
                this.warnedStaticCacheDisabled = true;
            }
            return null;
        }

        if (!this.imageSmoothing) {
            offscreen.ctx.imageSmoothingEnabled = false;
        }

        // Items below paint in CSS px, as on the visible canvas under its
        // pixel-ratio transform; this maps them onto the physical bitmap.
        if (pixelRatio !== 1) {
            offscreen.ctx.scale(pixelRatio, pixelRatio);
        }

        // Cache CSS pixel 0 is world minX/minY at renderScale — the same
        // mapping the per-item `pos` below uses, exposed so callbacks can
        // place world-space geometry (a world-unit gradient axis) inside
        // the cache.
        const toCacheSpace = (wx: number, wy: number) => ({
            x: (wx + DEFAULT_VALUES.CELL_CENTER_OFFSET - minX) * renderScale,
            y: (wy + DEFAULT_VALUES.CELL_CENTER_OFFSET - minY) * renderScale,
        });

        // Render all items using the provided render function
        resetPass?.();
        for (const item of items) {
            // A non-finite position paints nothing (the dynamic path culls it).
            // Static caches draw every item unculled, and @napi-rs/canvas aborts the
            // process on an arc() with a NaN or infinite center.
            if (!isFinitePoint(item)) {
                continue;
            }
            // World units only: the cache is rendered once at renderScale
            // and blitted afterwards, so a screen-pixel size could not hold
            // its size across zooms. `ignoreSizePx` keeps hit testing in
            // step with what is drawn here. The resolver also empties a box
            // with a negative or NaN extent, like the dynamic path.
            const { width: pxW, height: pxH } = resolveBoxPx(item, renderScale, false);
            const origin = resolveOrigin(item.origin);
            // Cache-space equivalent of worldToScreen: cache pixel 0 is world minX.
            const pos = {
                x: (item.x + DEFAULT_VALUES.CELL_CENTER_OFFSET - minX) * renderScale,
                y: (item.y + DEFAULT_VALUES.CELL_CENTER_OFFSET - minY) * renderScale,
            };
            const { x, y } = computeOriginOffset(pos, pxW, pxH, origin, this.camera.scale);

            renderFn(offscreen.ctx, item, x, y, pxW, pxH, toCacheSpace);
        }

        const cache: StaticCache<TCanvas> = {
            canvas: offscreen.canvas,
            worldBounds: { minX, minY, maxX, maxY },
            scale: renderScale,
            pixelRatio,
            requestedRatio,
            rerecord: () => this.createStaticCache(items, cacheKey, boundsOf, renderFn, resetPass, false),
        };
        if (store) {
            this.staticCaches.set(cacheKey, cache);
        }
        return cache;
    }

    /**
     * `config.imageSmoothing`, kept current by the renderer. The visible
     * context gets the flag from the renderer each frame; this copy is for
     * the static caches, which are recorded on contexts of their own.
     */
    imageSmoothing = true;

    /** Pixel ratio of the image export in progress, if any. */
    private exportRatio: number | undefined;

    /**
     * Run `paint` as an image export at `ratio` image pixels per CSS pixel.
     * A static cache holds a bitmap at the screen's ratio, which an export at
     * a higher one would stretch; while this runs such caches are re-recorded
     * at `ratio` for the one blit and thrown away, leaving the screen's
     * bitmaps in place.
     */
    withExportPixelRatio<T>(ratio: number, paint: () => T): T {
        const previous = this.exportRatio;
        this.exportRatio = ratio;
        try {
            return paint();
        } finally {
            this.exportRatio = previous;
        }
    }

    /** The pixel ratio to record at; non-finite or non-positive reads as 1. */
    private currentPixelRatio(): number {
        const ratio = this.exportRatio ?? this.pixelRatio();
        return Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
    }

    /**
     * A pixel-ratio change (browser zoom, another monitor) re-backs the
     * visible canvas, so re-record once at the new ratio (and the current
     * scale) to stay 1:1 with it. A failed re-record keeps the old bitmap and
     * is not retried until the ratio changes again.
     */
    private refreshStaticCache(current: StaticCache<TCanvas>, cacheKey: string): StaticCache<TCanvas> {
        const ratio = this.currentPixelRatio();
        if (ratio === current.requestedRatio) {
            return current;
        }
        const next = current.rerecord();
        if (!next) {
            current.requestedRatio = ratio;
            return current;
        }
        if (this.staticCaches.get(cacheKey) === current) {
            this.staticCaches.set(cacheKey, next);
        }
        return next;
    }

    /**
     * Helper to add a layer callback that blits from a static cache.
     */
    private addStaticCacheLayer(
        cache: StaticCache<TCanvas> | null,
        layer: number,
        options: RendererClipOptions | undefined,
        cacheKey: string,
    ): DrawHandle | null {
        if (!cache) {
            return null;
        }
        let screenCache = cache;

        return this.register(layer, options, ({ ctx, config, topLeft }) => {
            let current = screenCache;
            if (this.exportRatio !== undefined) {
                // An export: a sharper one-off bitmap when the screen's is too
                // coarse (a failed recording falls back to stretching it).
                if (this.exportRatio > current.pixelRatio) {
                    current = current.rerecord() ?? current;
                }
            } else {
                current = this.refreshStaticCache(screenCache, cacheKey);
                screenCache = current;
            }

            const cachedCanvas = current.canvas;
            const cachedBounds = current.worldBounds;
            // Physical cache pixels per world unit. Source rects are in the
            // cache's physical pixels; destination rects stay in CSS px, since
            // the visible context already carries the pixel-ratio transform.
            const cachedScale = current.scale * current.pixelRatio;

            const viewportWidth = config.size.width / config.scale;
            const viewportHeight = config.size.height / config.scale;

            // === Source Rectangle (cached canvas coordinates) ===
            // These define which region of the offscreen cache canvas to copy FROM
            // Calculated by finding viewport position relative to cache origin, then scaling to cache resolution
            let cacheSourceX = (topLeft.x - cachedBounds.minX) * cachedScale;
            let cacheSourceY = (topLeft.y - cachedBounds.minY) * cachedScale;
            let cacheSourceWidth = viewportWidth * cachedScale;
            let cacheSourceHeight = viewportHeight * cachedScale;

            // === Destination Rectangle (screen coordinates) ===
            // These define where to draw the copied region TO on the visible canvas
            // Note: These values get adjusted below when viewport extends beyond cached bounds
            let screenDestX = 0;
            let screenDestY = 0;
            let screenDestWidth = config.size.width;
            let screenDestHeight = config.size.height;

            // === Bounds Clamping ===
            // Problem: When viewport pans beyond the cached area, source coordinates become invalid
            //          (negative or exceeding cache dimensions). Mobile browsers
            //          fail silently or render incorrectly with out-of-bounds drawImage coordinates.
            // Solution: Clamp source rect to valid cache bounds and adjust destination rect to
            //           maintain correct positioning - only draw the portion that exists in cache.
            const cacheWidth = cachedCanvas.width;
            const cacheHeight = cachedCanvas.height;

            // Clamp left/top: When viewport is beyond cache's top-left corner
            // Shift destination right/down to compensate for the missing cached area
            if (cacheSourceX < 0) {
                const offsetWorld = -cacheSourceX / cachedScale;
                screenDestX = offsetWorld * config.scale;
                screenDestWidth -= screenDestX;
                cacheSourceWidth += cacheSourceX;
                cacheSourceX = 0;
            }
            if (cacheSourceY < 0) {
                const offsetWorld = -cacheSourceY / cachedScale;
                screenDestY = offsetWorld * config.scale;
                screenDestHeight -= screenDestY;
                cacheSourceHeight += cacheSourceY;
                cacheSourceY = 0;
            }

            // Clamp right/bottom: When viewport extends past cache's bottom-right corner
            // Shrink destination to avoid stretching the cached content
            if (cacheSourceX + cacheSourceWidth > cacheWidth) {
                const excess = cacheSourceX + cacheSourceWidth - cacheWidth;
                const excessWorld = excess / cachedScale;
                cacheSourceWidth = cacheWidth - cacheSourceX;
                screenDestWidth -= excessWorld * config.scale;
            }
            if (cacheSourceY + cacheSourceHeight > cacheHeight) {
                const excess = cacheSourceY + cacheSourceHeight - cacheHeight;
                const excessWorld = excess / cachedScale;
                cacheSourceHeight = cacheHeight - cacheSourceY;
                screenDestHeight -= excessWorld * config.scale;
            }

            // Only draw if there's something to draw
            if (cacheSourceWidth > 0 && cacheSourceHeight > 0 && screenDestWidth > 0 && screenDestHeight > 0) {
                ctx.drawImage(
                    cachedCanvas,
                    cacheSourceX,
                    cacheSourceY,
                    cacheSourceWidth,
                    cacheSourceHeight,
                    screenDestX,
                    screenDestY,
                    screenDestWidth,
                    screenDestHeight,
                );
            }
        });
    }

    /**
     * Draw rectangles with pre-rendering cache.
     * Renders all items once to an offscreen canvas, then blits the visible portion each frame.
     * Ideal for large static datasets like mini-maps.
     * @param items Array of draw objects
     * @param cacheKey Unique key for this cache (e.g., "minimap-items")
     * @param layer Layer order
     */
    drawStaticRect(items: Array<Rect>, cacheKey: string, layer: number = 1, options?: RendererClipOptions): DrawHandle {
        let lastFillStyle: string | CanvasGradientLike | undefined;
        let lastStrokeStyle: string | undefined;
        // The cache is built in one pass, so this memo spans that whole pass.
        const gradients = new Map<string, CanvasGradientLike>();
        // Reset before every recording: a pixel-ratio change re-records into a
        // fresh context whose fill and stroke start at the defaults.
        const resetPass = () => {
            lastFillStyle = undefined;
            lastStrokeStyle = undefined;
            gradients.clear();
        };

        const cache = this.createStaticCache(
            items,
            cacheKey,
            staticRectPaintBounds,
            (ctx, item, x, y, pxW, pxH, toCacheSpace) => {
                const style = item.style;
                const rotationDeg = item.rotate ?? 0;
                const rotation = rotationDeg * (Math.PI / 180);
                // Cache renders at the current camera scale, so world-unit radii
                // resolve against it (the bitmap then scales with the camera).
                const radius = resolveRadiusPx(item.radius, this.camera.scale);

                const fill =
                    style?.fillStyle !== undefined
                        ? this.toFillStyle(
                              ctx,
                              style.fillStyle,
                              rotationDeg !== 0
                                  ? { x: -pxW / 2, y: -pxH / 2, width: pxW, height: pxH }
                                  : { x, y, width: pxW, height: pxH },
                              gradients,
                              rotationDeg !== 0
                                  ? (wx, wy) => unrotate(toCacheSpace(wx, wy), x + pxW / 2, y + pxH / 2, rotation)
                                  : toCacheSpace,
                          )
                        : undefined;
                if (fill !== undefined && fill !== lastFillStyle) {
                    ctx.fillStyle = fill;
                    lastFillStyle = fill;
                }
                if (style?.strokeStyle && style.strokeStyle !== lastStrokeStyle) {
                    ctx.strokeStyle = style.strokeStyle;
                    lastStrokeStyle = style.strokeStyle;
                }

                if (rotationDeg !== 0) {
                    const centerX = x + pxW / 2;
                    const centerY = y + pxH / 2;
                    ctx.save();
                    ctx.translate(centerX, centerY);
                    ctx.rotate(rotation);
                    ctx.beginPath();
                    if (radius && ctx.roundRect) {
                        ctx.roundRect(-pxW / 2, -pxH / 2, pxW, pxH, radius);
                    } else {
                        ctx.rect(-pxW / 2, -pxH / 2, pxW, pxH);
                    }
                    this.fillStrokePath(ctx, style, this.camera.scale);
                    ctx.restore();
                } else {
                    ctx.beginPath();
                    if (radius && ctx.roundRect) {
                        ctx.roundRect(x, y, pxW, pxH, radius);
                    } else {
                        ctx.rect(x, y, pxW, pxH);
                    }
                    this.fillStrokePath(ctx, style, this.camera.scale);
                }
            },
            resetPass,
        );

        if (!cache) {
            // Every fallback keeps the static world-size contract, just like
            // the cache and hit tester, without mutating the caller's items.
            return this.drawRect(
                items.map(({ sizePx: _sizePx, widthPx: _widthPx, heightPx: _heightPx, ...rest }) => rest),
                layer,
                options,
            );
        }

        return this.addStaticCacheLayer(cache, layer, options, cacheKey)!;
    }

    /**
     * Draw images with pre-rendering cache.
     * Renders all items once to an offscreen canvas, then blits the visible portion each frame.
     * Ideal for large static datasets like terrain tiles or static decorations.
     * @param items Array of image objects with position and platform image handle
     * @param cacheKey Unique key for this cache (e.g., "terrain-cache")
     * @param layer Layer order
     */
    drawStaticImage(
        items: Array<ImageItem<TImage>>,
        cacheKey: string,
        layer: number = 1,
        options?: RendererClipOptions,
    ): DrawHandle {
        const cache = this.createStaticCache(
            items,
            cacheKey,
            (item) => staticImagePaintBounds(item, item.img.width, item.img.height),
            (ctx, item, x, y, pxSize, _pxH) => {
                const img = item.img;
                const sprite = item.sprite;
                const opacity = item.opacity ?? 1;
                const rotationDeg = item.rotate ?? 0;
                const rotation = rotationDeg * (Math.PI / 180);
                const flipX = item.flipX === true;
                const flipY = item.flipY === true;
                const srcW = sprite?.w ?? img.width;
                const srcH = sprite?.h ?? img.height;
                const aspect = srcW / srcH;
                let drawW = pxSize;
                let drawH = pxSize;

                if (aspect > 1) {
                    drawH = pxSize / aspect;
                } else {
                    drawW = pxSize * aspect;
                }

                // x, y are top-left of pxSize box, need to center image within it
                const imgX = x + (pxSize - drawW) / 2;
                const imgY = y + (pxSize - drawH) / 2;

                if (rotationDeg !== 0 || flipX || flipY) {
                    const centerX = imgX + drawW / 2;
                    const centerY = imgY + drawH / 2;
                    ctx.save();
                    ctx.translate(centerX, centerY);
                    if (rotationDeg !== 0) {
                        ctx.rotate(rotation);
                    }
                    // Flip is scale-independent, so unlike sizePx it is honored
                    // in static caches too (mirrored first, rotation second).
                    if (flipX || flipY) {
                        ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
                    }
                    this.blitImage(ctx, img, sprite, -drawW / 2, -drawH / 2, drawW, drawH, opacity);
                    ctx.restore();
                } else {
                    this.blitImage(ctx, img, sprite, imgX, imgY, drawW, drawH, opacity);
                }
            },
        );

        if (!cache) {
            return this.drawImage(
                items.map(({ sizePx: _sizePx, ...rest }) => rest),
                layer,
                options,
            );
        }

        return this.addStaticCacheLayer(cache, layer, options, cacheKey)!;
    }

    /**
     * Draw circles with pre-rendering cache.
     * Renders all items once to an offscreen canvas, then blits the visible portion each frame.
     * Ideal for large static datasets like mini-maps.
     * @param items Array of draw objects
     * @param cacheKey Unique key for this cache (e.g., "minimap-circles")
     * @param layer Layer order
     */
    drawStaticCircle(
        items: Array<Circle>,
        cacheKey: string,
        layer: number = 1,
        options?: RendererClipOptions,
    ): DrawHandle {
        let lastFillStyle: string | CanvasGradientLike | undefined;
        let lastStrokeStyle: string | undefined;
        const gradients = new Map<string, CanvasGradientLike>();
        // Reset before every recording: a pixel-ratio change re-records into a
        // fresh context whose fill and stroke start at the defaults.
        const resetPass = () => {
            lastFillStyle = undefined;
            lastStrokeStyle = undefined;
            gradients.clear();
        };

        const cache = this.createStaticCache(
            items,
            cacheKey,
            staticCirclePaintBounds,
            (ctx, item, x, y, pxSize, _pxH, toCacheSpace) => {
                const style = item.style;
                const radius = pxSize / 2;
                // Same arc() guard as drawCircle: without it a negative radius
                // throws at registration, while the cache records.
                if (!(radius > 0)) {
                    return;
                }

                const fill =
                    style?.fillStyle !== undefined
                        ? this.toFillStyle(
                              ctx,
                              style.fillStyle,
                              { x, y, width: pxSize, height: pxSize },
                              gradients,
                              toCacheSpace,
                          )
                        : undefined;
                if (fill !== undefined && fill !== lastFillStyle) {
                    ctx.fillStyle = fill;
                    lastFillStyle = fill;
                }
                if (style?.strokeStyle && style.strokeStyle !== lastStrokeStyle) {
                    ctx.strokeStyle = style.strokeStyle;
                    lastStrokeStyle = style.strokeStyle;
                }

                ctx.beginPath();
                ctx.arc(x + radius, y + radius, radius, 0, Math.PI * 2);
                this.fillStrokePath(ctx, style, this.camera.scale);
            },
            resetPass,
        );

        if (!cache) {
            return this.drawCircle(
                items.map(({ sizePx: _sizePx, ...rest }) => rest),
                layer,
                options,
            );
        }

        return this.addStaticCacheLayer(cache, layer, options, cacheKey)!;
    }

    /**
     * Clear a static cache
     *
     * Drops the stored reference to the pre-rendered bitmap. It does not
     * re-render anything: an already-registered layer keeps blitting the bitmap
     * it captured. Every `drawStatic*` call renders a fresh cache, so to refresh
     * content, remove the old draw handle and register the call again.
     * @param cacheKey The cache key to clear, or undefined to clear all
     */
    clearStaticCache(cacheKey?: string) {
        if (cacheKey) {
            this.staticCaches.delete(cacheKey);
        } else {
            this.staticCaches.clear();
        }
    }

    /**
     * LAYER METHODS
     */
    /**
     * Remove a specific draw callback by handle.
     * Does not clear other callbacks on the same layer.
     */
    removeDrawHandle(handle: DrawHandle) {
        this.drawChanges.remove(handle);
        this.layers.remove(handle);
    }

    /**
     * Clear all draw callbacks from a specific layer.
     * Use this before redrawing dynamic content to prevent accumulation.
     * @param layer Layer index to clear.
     * @example
     * ```ts
     * engine.clearLayer(1);
     * engine.drawRect(newRects, 1);
     * engine.render();
     * ```
     */
    clearLayer(layer: number) {
        this.drawChanges.clear(layer);
        this.layers.clear(layer);
    }

    /**
     * Clear all draw callbacks from all layers.
     * Useful for complete scene reset.
     * @example
     * ```ts
     * engine.clearAll();
     * // Redraw everything from scratch
     * ```
     */
    clearAll() {
        this.drawChanges.clear();
        this.layers.clear();
    }

    /**
     * Release cached canvases and layer callbacks.
     */
    destroy() {
        this.drawChanges.clear();
        this.textBounds.clear();
        this.staticCaches.clear();
        this.layers.clear();
    }
}
