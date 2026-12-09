import { Coords, LineStyle } from ".";
import type { DefaultImage, ImageSource } from "./platform";

/** One color stop of a gradient ramp. `offset` is `0..1` along the axis. */
export type ColorStop = {
    offset: number;
    color: string;
};

/**
 * A linear gradient fill: a color ramp along the axis from {@link from} to
 * {@link to}.
 *
 * With the default `"box"` units the endpoints are fractions of the drawn
 * box (for a path, its conservative box; see {@link PathStyle.fillStyle}) —
 * `{ x: 0, y: 0 }` to `{ x: 0, y: 1 }` is "top to bottom" for every item
 * that uses it, whatever its size or position, so one gradient object can be
 * shared by a whole series. `"world"` units place the endpoints in world
 * coordinates instead, for a ramp that spans the scene rather than the item;
 * it then moves and scales with the camera like any other world geometry.
 *
 * Stops are normalized before painting: offsets are clamped to `0..1` and
 * sorted ascending, with stops sharing an offset keeping their authored order
 * so a hard color break stays a hard break. An empty list paints nothing; a
 * single stop paints that color flat. A zero-length axis (`from` and `to` on
 * the same point) paints nothing, as in Canvas2D, whatever the stops.
 */
export type LinearGradient = {
    type: "linear";
    from: Coords;
    to: Coords;
    stops: ColorStop[];
    /** Default `"box"`. */
    units?: "box" | "world";
};

/**
 * Anything that can fill a shape: a CSS color string or a gradient.
 *
 * Strokes and text stay plain color strings. A stroke has no box to normalize
 * a gradient against, and "along the stroke" and "across the stroke" are both
 * reasonable readings of the same axis, so the ambiguity is left out of the
 * API rather than resolved differently per renderer.
 */
export type Paint = string | LinearGradient;

export type DrawObject<TData = unknown> = {
    /**
     * Position in world units (item space: integers are cell centers). Must
     * be finite, like `y`: an item at `NaN` or ±Infinity paints nothing and
     * never hits, on every renderer.
     */
    x: number;
    y: number;
    /**
     * Size in world units (a rect's side, a circle's diameter, an image's
     * fit box). Default 1. Must be >= 0, like every size field: a negative or
     * `NaN` size, width or height empties the item, so it paints nothing (no
     * fill, no border) and never hits, on every renderer.
     */
    size?: number;
    origin?: {
        mode?: "cell" | "self";
        x?: number; // 0 to 1
        y?: number; // 0 to 1
    };
    style?: {
        /** Fill color, or a gradient. See {@link Paint}. */
        fillStyle?: Paint;
        strokeStyle?: string;
        /**
         * Border width in world units; scales with zoom like the item's
         * geometry. Ignored when `lineWidthPx` is set. Default: 1px hairline.
         */
        lineWidth?: number;
        /**
         * Border width in screen pixels, independent of zoom.
         * Takes precedence over `lineWidth`.
         */
        lineWidthPx?: number;
        /**
         * Border dash pattern in world units (dashes are anchored to the shape
         * and scale with zoom). Follows Canvas2D `setLineDash` semantics.
         * Ignored when `lineDashPx` is set. Omit for a solid border.
         */
        lineDash?: number[];
        /**
         * Border dash pattern in screen pixels, independent of zoom.
         * Takes precedence over `lineDash`.
         */
        lineDashPx?: number[];
    };
    /** Rotation angle in degrees (0 = no rotation, positive = clockwise) */
    rotate?: number;
    /**
     * Border radius in world units; scales with zoom so corners stay
     * proportional to the shape. Single value for all corners, or array for
     * [topLeft, topRight, bottomRight, bottomLeft].
     */
    radius?: number | number[];
    /**
     * Arbitrary app data attached to the item. Never read by the engine or
     * renderers; carried through so `hitTest` results can identify the item
     * without relying on array positions.
     */
    data?: TData;
};

export type Rect<TData = unknown> = DrawObject<TData> & {
    /**
     * Width in world units. Defaults to `size`, so square rects are unchanged.
     * Must be >= 0: a negative or `NaN` width (or height) empties the whole
     * rect. To grow a bar the other way, keep the extent positive and move
     * its `origin` instead. A zero width with a positive height still strokes
     * as a line.
     */
    width?: number;
    /** Height in world units. Defaults to `size`. Must be >= 0, see {@link width}. */
    height?: number;
    /**
     * Fixed size in screen pixels for both axes, independent of zoom — the
     * Rect counterpart of {@link Circle.sizePx} and Text's `fontPx`. Takes
     * precedence over {@link DrawObject.size} and {@link width}/{@link height},
     * and is itself overridden per axis by {@link widthPx}/{@link heightPx}.
     * Ignored by `drawStaticRect`: static caches replay at their recorded
     * scale, so pixel sizing cannot hold there. Must be >= 0, like
     * {@link width}.
     */
    sizePx?: number;
    /**
     * Fixed width in screen pixels. Wins over {@link sizePx} and
     * {@link width}. Same static-cache caveat as {@link sizePx}. Must be >= 0,
     * like {@link width}.
     */
    widthPx?: number;
    /** Fixed height in screen pixels. See {@link widthPx}. */
    heightPx?: number;
};

export type Circle<TData = unknown> = Omit<DrawObject<TData>, "rotate" | "radius"> & {
    /**
     * Fixed diameter in screen pixels, independent of zoom — the marker
     * pattern (station dots, POI markers) analog of Text's `fontPx`. Takes
     * precedence over {@link DrawObject.size}. Ignored by `drawStaticCircle`:
     * static caches replay at their recorded scale, so pixel sizing cannot
     * hold there. Must be >= 0: a negative or `NaN` diameter paints nothing
     * and never hits.
     */
    sizePx?: number;
};

/**
 * Horizontal text alignment. Mirrors the DOM `CanvasTextAlign` values but is
 * declared locally so core's public types do not require the DOM lib (needed by
 * non-DOM renderers such as React Native / Skia).
 */
export type TextAlign = "center" | "end" | "left" | "right" | "start";

/**
 * Vertical text baseline. Mirrors the DOM `CanvasTextBaseline` values; declared
 * locally for the same platform-agnostic reason as {@link TextAlign}.
 */
export type TextBaseline = "alphabetic" | "bottom" | "hanging" | "ideographic" | "middle" | "top";

/**
 * Font weight. The portable intersection of the platforms: Canvas2D's font
 * shorthand also accepts the relative `bolder`/`lighter`, which Skia has no
 * equivalent for, so they are left out rather than silently ignored on
 * native. Declared locally for the same platform-agnostic reason as
 * {@link TextAlign}.
 */
export type FontWeight = "normal" | "bold" | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900;

/**
 * A source rectangle inside a spritesheet image, in sheet pixels.
 * Used to draw a sub-region (frame) of a larger image.
 */
export type SpriteRect = {
    x: number;
    y: number;
    w: number;
    h: number;
};

/**
 * An image to draw. `TImage` is the platform-specific image handle and defaults
 * to `HTMLImageElement` when DOM types are available, or `unknown` otherwise.
 * Other renderers parameterize it (e.g. `SkImage` or the server's `Image`).
 */
export type ImageItem<TImage = DefaultImage, TData = unknown> = Omit<DrawObject<TData>, "style" | "radius"> & {
    /**
     * The image to draw. On the web this is an `HTMLImageElement` or a canvas,
     * `OffscreenCanvas` or `ImageBitmap` (see {@link ImageSource}).
     */
    img: ImageSource<TImage>;
    /**
     * Source rectangle in sheet pixels. When set, only this sub-region of
     * `img` is drawn (spritesheet frame); when omitted the whole image is drawn.
     */
    sprite?: SpriteRect;
    /**
     * Fixed size in screen pixels, independent of zoom — for marker-style
     * images that must stay readable at any zoom level. Takes precedence
     * over {@link DrawObject.size}. Ignored by `drawStaticImage`: static
     * caches replay at their recorded scale, so pixel sizing cannot hold
     * there. Must be >= 0: a negative or `NaN` size paints nothing (it is not
     * a mirror; use {@link flipX}/{@link flipY}) and never hits.
     */
    sizePx?: number;
    /**
     * Mirror the image horizontally. Unlike `rotate`, flipping produces a
     * true mirror (a right-facing sprite faces left), which no rotation can.
     * Applied around the draw box center; combines with `rotate` and
     * spritesheet frames, and works in `drawStaticImage` too.
     */
    flipX?: boolean;
    /** Mirror the image vertically. See {@link flipX}. */
    flipY?: boolean;
    /**
     * Opacity from 0 (transparent) to 1 (opaque). Default: 1.
     * Useful for ghost/preview placements in editor-style apps.
     */
    opacity?: number;
};
export type Text<TData = unknown> = Omit<DrawObject<TData>, "radius" | "size" | "origin"> & {
    text: string;
    /**
     * Font size in world units: the font's em box spans `size` world units, so
     * rendered pixel height is `size * scale` and text scales with zoom.
     * Ignored when {@link fontPx} is set. Default: 1
     */
    size?: number;
    /**
     * Fixed font size in CSS pixels, independent of zoom. Use for labels that
     * must stay readable at any zoom level. Takes precedence over {@link size}.
     */
    fontPx?: number;
    style?: {
        fillStyle?: string;
        /** Font family (default: "sans-serif") */
        fontFamily?: string;
        /** Font weight (default: the family's normal weight). */
        fontWeight?: FontWeight;
        textAlign?: TextAlign;
        textBaseline?: TextBaseline;
    };
};
export type Line<TData = unknown> = {
    /**
     * Start point in world units. Both endpoints must be finite: a line with
     * a `NaN` or ±Infinity coordinate paints nothing and never hits.
     */
    from: Coords;
    /** End point in world units. Must be finite, see {@link from}. */
    to: Coords;
    /**
     * Per-item style, overlaying the call-level `style` argument field by
     * field — mixed-style batches no longer need one `drawLine` call per
     * style. Registration-time like every item style, so unlike `styleOf`
     * decorations it may change `lineWidth`/`lineWidthPx`: hit testing
     * resolves this item's own stroke width. `styleOf` decorations still
     * overlay both at paint time.
     */
    style?: LineStyle;
    /**
     * Arbitrary app data attached to the segment. Never read by the engine or
     * renderers; carried through so `hitTest` results can identify the item
     * without relying on array positions.
     */
    data?: TData;
};

/** Per-item styling for {@link PathItem}. Same unit convention as elsewhere:
 * plain values are world units and scale with zoom; `*Px` variants are screen
 * pixels and take precedence over their world counterpart. */
export type PathStyle = {
    /** Fill color, or a gradient ({@link Paint}). Setting it makes the path a
     * filled shape: the outline is implicitly closed for filling and hit
     * testing covers the interior. A gradient's `"box"` units are relative to
     * the path's conservative box: it spans every vertex and control point,
     * plus the full circle of each arc. That is exact for `points` and
     * straight segments, but curves and partial arcs can sit well inside it,
     * so only part of the ramp shows on them. Use `units: "world"` to place
     * the ramp exactly. */
    fillStyle?: Paint;
    strokeStyle?: string;
    /** Stroke width in world units; scales with zoom. Ignored when
     * {@link lineWidthPx} is set. Default: 1px hairline. */
    lineWidth?: number;
    /** Stroke width in screen pixels, independent of zoom. */
    lineWidthPx?: number;
    /** Dash pattern in world units (anchored to the world, scales with zoom).
     * Ignored when {@link lineDashPx} is set. Omit for a solid line. */
    lineDash?: number[];
    /** Dash pattern in screen pixels, independent of zoom. */
    lineDashPx?: number[];
    /** Corner rounding radius in world units, applied at every interior
     * vertex of `points` (and the closing corners when `closed`). `points`
     * form only — with `commands`, draw arcs explicitly. Ignored when
     * {@link cornerRadiusPx} is set. */
    cornerRadius?: number;
    /** Corner rounding radius in screen pixels, independent of zoom. */
    cornerRadiusPx?: number;
};

/**
 * One drawing command of a free-form path, mirroring the Canvas2D path API.
 * Coordinates and radii are world units (item space); angles are degrees
 * (engine convention, like `rotate`) — renderers convert to radians.
 *
 * Every number must be finite. A path whose command list holds a `NaN` or
 * infinite value, or an arc with a negative `radius`, paints nothing and
 * never hits, on every renderer.
 */
export type PathCommand =
    | { type: "moveTo"; x: number; y: number }
    | { type: "lineTo"; x: number; y: number }
    /**
     * Center-based circular arc from `startAngle` to `endAngle` (degrees,
     * 0 = +x axis, positive angles sweep clockwise in screen space). `ccw`
     * defaults to false. Like Canvas2D, a line connects the current point to
     * the arc's start when the subpath is already open. `radius` must be zero
     * or positive: a negative one empties the whole path (Canvas2D's own
     * `arc()` would throw).
     */
    | {
          type: "arc";
          x: number;
          y: number;
          radius: number;
          startAngle: number;
          endAngle: number;
          ccw?: boolean;
      }
    | { type: "quadraticCurveTo"; cpx: number; cpy: number; x: number; y: number }
    | { type: "bezierCurveTo"; cp1x: number; cp1y: number; cp2x: number; cp2y: number; x: number; y: number }
    | { type: "closePath" };

/**
 * A free-form path: either a `points` polyline or a Canvas2D-style
 * `commands` list (curves, arcs, multiple subpaths, holes).
 *
 * `points` describes an open polyline; `closed` joins the last point back to
 * the first. `commands` is fully free-form: each `moveTo` starts a new
 * subpath, so one item can be an outline plus holes — under the `"evenodd"`
 * fill rule any overlapping subpath punches a hole; under `"nonzero"` a hole
 * must wind in the opposite direction of its outer ring.
 *
 * Setting `style.fillStyle` fills the shape (open subpaths close implicitly
 * for filling, like Canvas2D `fill()`), and filled paths hit-test against
 * their interior. Unfilled paths hit-test against the stroke itself.
 */
export type PathItem<TData = unknown> = {
    /**
     * Free-form command list. Mutually exclusive with {@link points} —
     * when both are set, `commands` wins.
     */
    commands?: PathCommand[];
    /**
     * Polyline vertices in world units (item space: integers are cell
     * centers). Must be finite: one `NaN` or ±Infinity point makes the whole
     * path paint nothing and never hit.
     */
    points?: Coords[];
    /**
     * Join the last point back to the first with a closing segment.
     * `points` form only — with `commands`, use a `closePath` command.
     */
    closed?: boolean;
    /**
     * Fill rule used for filling and interior hit testing, mirroring Canvas2D:
     * `"nonzero"` (default) counts winding, `"evenodd"` alternates — the
     * difference shows on self-intersecting outlines (e.g. a star polygon).
     */
    fillRule?: "nonzero" | "evenodd";
    style?: PathStyle;
    /**
     * Arbitrary app data attached to the item. Never read by the engine or
     * renderers; carried through so `hitTest` results can identify the item
     * without relying on array positions.
     */
    data?: TData;
};
