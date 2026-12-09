import { type Coords } from "@canvas-tile-engine/core";
import { RGBA } from "../../utils/color";
import { boundedGradientT, maxVertexGradientT } from "./gradientParam";
import {
    LINE_FRAGMENT_SHADER,
    LINE_VERTEX_SHADER,
    shapeFragmentShaderAA,
    SHAPE_FRAGMENT_SHADER_AA_300,
    SHAPE_FRAGMENT_SHADER_HARD,
    SHAPE_VERTEX_SHADER,
    SHAPE_VERTEX_SHADER_300,
    TEXTURE_FRAGMENT_SHADER,
    TEXTURE_VERTEX_SHADER,
} from "./shaders";

/** A filled rounded box (also used for circles, where radius === half extent). */
export interface ShapeInstance {
    /** Center X in CSS pixels. */
    cx: number;
    /** Center Y in CSS pixels. */
    cy: number;
    /** Half width in CSS pixels. */
    halfW: number;
    /** Half height in CSS pixels. */
    halfH: number;
    /** Corner radii in CSS pixels, [topLeft, topRight, bottomRight, bottomLeft] (0 = sharp). */
    radius: [number, number, number, number];
    /** Rotation around the center in radians. */
    rotation: number;
    /** Normalized RGBA color. */
    color: RGBA;
    /**
     * Gradient fill, replacing {@link color}. The axis is in the shape's own
     * local (unrotated, center-origin) space, so a gradient rotates with its
     * shape; `row` indexes the ramp atlas from {@link GLRenderer.rampRow}.
     */
    gradient?: ShapeGradient;
}

/** A gradient fill resolved for the GPU. */
export interface ShapeGradient {
    axis: { x0: number; y0: number; x1: number; y1: number };
    /**
     * Atlas row from {@link GLRenderer.rampRow}. It stays valid until the next
     * {@link GLRenderer.beginFrame}, or until a later `rampRow` call restarts
     * the atlas, which it only does after running that call's `beforeReset`.
     */
    row: number;
}

/** One normalized, parsed color stop of a gradient ramp. */
export interface RampStop {
    offset: number;
    color: RGBA;
}

/** A solid colored line segment with a pixel width. */
export interface LineInstance {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    /** Stroke width in CSS pixels. */
    width: number;
    color: RGBA;
    /** Shared offsets at joined contour vertices; omitted for flat butt caps. */
    startOffset?: Coords;
    endOffset?: Coords;
    /** One contour: translucent self-overlap must be painted only once. */
    strokeGroup?: object;
}

/** A textured quad (image) in CSS-pixel space. */
export interface ImageInstance {
    texture: WebGLTexture;
    /** Top-left X in CSS pixels. */
    x: number;
    /** Top-left Y in CSS pixels. */
    y: number;
    /** Draw width in CSS pixels. */
    w: number;
    /** Draw height in CSS pixels. */
    h: number;
    /** Rotation around the center in radians. */
    rotation: number;
    /** Opacity multiplier in [0, 1]. */
    alpha: number;
    /** Normalized texcoord of the left/top edge (default: 0). Used for spritesheet frames. */
    u0?: number;
    v0?: number;
    /** Normalized texcoord of the right/bottom edge (default: 1). Used for spritesheet frames. */
    u1?: number;
    v1?: number;
}

type GL = WebGLRenderingContext;

const SHAPE_FLOATS_PER_VERTEX = 16; // pos(2) local(2) halfSize(2) radius(4) color(4) gradT(1) gradRow(1)
const LINE_FLOATS_PER_VERTEX = 8; // pos(2) color(4) gradT(1) gradRow(1)

/** Samples per ramp row. 256 is the usual gradient LUT width and is exact for 8-bit color. */
const RAMP_WIDTH = 256;
const RAMP_ROW_BYTES = RAMP_WIDTH * 4;
/**
 * Rows the atlas may keep across frames; a scene realistically holds a
 * handful. A soft cap: one frame may use more (see {@link GLRenderer.rampRow}).
 */
const RAMP_ROWS_SOFT_CAP = 256;
/**
 * The most rows one atlas can hold, whatever the texture size limit says. The
 * fragment shaders run at mediump, which may be fp16: (row + 0.5) is exact
 * there only below 1024, so a taller atlas would blend a row with its
 * neighbor on such GPUs. With a power-of-two height up to this bound, the
 * shader's row coordinate is exact even at fp16.
 */
const RAMP_ROWS_HARD_CAP = 1024;
/** `a_gradRow` for a solid fill. */
const NO_GRADIENT = -1;
const TEXTURE_FLOATS_PER_VERTEX = 4; // pos(2) texcoord(2)

interface ShapeProgram {
    program: WebGLProgram;
    a_position: number;
    a_local: number;
    a_halfSize: number;
    a_radius: number;
    a_color: number;
    a_gradT: number;
    a_gradRow: number;
    u_resolution: WebGLUniformLocation | null;
    u_ramp: WebGLUniformLocation | null;
    u_rampRows: WebGLUniformLocation | null;
}

interface LineProgram {
    program: WebGLProgram;
    a_position: number;
    a_color: number;
    a_gradT: number;
    a_gradRow: number;
    u_resolution: WebGLUniformLocation | null;
    u_ramp: WebGLUniformLocation | null;
    u_rampRows: WebGLUniformLocation | null;
}

interface TextureProgram {
    program: WebGLProgram;
    a_position: number;
    a_texcoord: number;
    u_resolution: WebGLUniformLocation | null;
    u_texture: WebGLUniformLocation | null;
    u_alpha: WebGLUniformLocation | null;
}

/**
 * One cached upload: the GL handle and the size it was uploaded at. It must
 * never reference its source, because the FinalizationRegistry holds it
 * strongly and would keep that source alive forever.
 */
interface TextureEntry {
    texture: WebGLTexture;
    width: number;
    height: number;
}

/** An atlas row and the last frame that asked for it. */
interface RampEntry {
    row: number;
    frame: number;
}

/**
 * What a ramp row's texels depend on: the normalized stops and their parsed
 * colors, nothing else. The axis travels per instance, so gradients that
 * differ only in direction or units share a row, and so do equal colors
 * spelled differently.
 */
function rampKey(stops: readonly RampStop[]): string {
    let key = "";
    for (const { offset, color } of stops) {
        key += `${offset}:${color[0]},${color[1]},${color[2]},${color[3]};`;
    }
    return key;
}

/** Smallest power of two that is at least `n` (n >= 1). */
function ceilPowerOfTwo(n: number): number {
    let p = 1;
    while (p < n) {
        p *= 2;
    }
    return p;
}

/** Largest power of two that is at most `n` (n >= 1). */
function floorPowerOfTwo(n: number): number {
    let p = 1;
    while (p * 2 <= n) {
        p *= 2;
    }
    return p;
}

/**
 * Thin batched drawing layer over a raw WebGL context.
 *
 * Each `draw*` call uploads a freshly built vertex array and issues a single
 * draw call, so a contiguous run of thousands of fill-only rects collapses into
 * one GPU batch. Calls execute immediately and in order; callers must split
 * batches when switching between fills and strokes to preserve paint order.
 * @internal
 */
export class GLRenderer {
    private gl: GL;

    private shape: ShapeProgram;
    private line: LineProgram;
    private texture: TextureProgram;

    private shapeBuffer: WebGLBuffer;
    private lineBuffer: WebGLBuffer;
    private textureBuffer: WebGLBuffer;

    /** Gradient ramp atlas: one RAMP_WIDTH row per distinct ramp. */
    private rampTexture: WebGLTexture | null = null;
    private rampRows = new Map<string, RampEntry>();
    /** CPU copy of the atlas; its capacity is always a power of two rows. */
    private rampPixels = new Uint8Array(RAMP_ROW_BYTES);
    /** Height of the ramp texture as last allocated on the GPU (0: never). */
    private rampTextureRows = 0;
    /** First row written since the last upload (Infinity: none). */
    private rampDirtyFrom = Infinity;
    /** Most rows the atlas may hold: the hard cap, or less on a small texture size limit. */
    private maxRampRows: number;
    /** Counts {@link beginFrame} calls, to stamp the rows each frame uses. */
    private rampFrame = 0;
    /** Distinct rows asked for since the frame began (or since a mid-frame restart). */
    private rampRowsInFrame = 0;

    /**
     * Uploaded textures, keyed weakly so the cache never keeps alive an image
     * the app has dropped. Once a source is collected, {@link textureRegistry}
     * deletes its texture, so GPU memory follows the app's image set instead
     * of growing for the renderer's whole lifetime.
     */
    private textures = new WeakMap<TexImageSource, TextureEntry>();
    /** Entries whose texture is still allocated, for {@link dispose}: a WeakMap cannot be iterated. */
    private liveTextures = new Set<TextureEntry>();
    /**
     * Deletes a collected source's texture; each entry is its own unregister
     * token. This can never pull a texture out from under a batch: a source
     * stays reachable while a draw registration's items reference it, image
     * batches are drawn synchronously within the frame, and cleanup callbacks
     * only run as separate tasks.
     */
    private textureRegistry = new FinalizationRegistry<TextureEntry>((entry) => {
        // An entry already released (invalidated, replaced, or disposed) is
        // no longer live, and its texture is already gone.
        if (this.liveTextures.delete(entry)) {
            this.gl.deleteTexture(entry.texture);
        }
    });
    /** Sources that threw on upload (not CORS-clean); retried only after {@link invalidateTexture}. */
    private taintedSources = new WeakSet<TexImageSource>();

    private cssWidth = 0;
    private cssHeight = 0;
    /** Backing-store pixels per CSS pixel; scissor rectangles are device-space. */
    private dpr = 1;

    constructor(gl: GL) {
        this.gl = gl;

        // A lost context answers null; keep the bound the atlas always had.
        const maxTextureSize: unknown = gl.getParameter(gl.MAX_TEXTURE_SIZE);
        this.maxRampRows =
            typeof maxTextureSize === "number" && maxTextureSize >= 1
                ? Math.min(RAMP_ROWS_HARD_CAP, floorPowerOfTwo(maxTextureSize))
                : RAMP_ROWS_SOFT_CAP;

        // Derivatives (fwidth) are core in GLSL ES 3.00 but not in ESSL 1.00, and some
        // WebGL2 drivers reject the OES_standard_derivatives extension pragma outright
        // rather than polyfilling it onto ESSL 1.00. So WebGL2 gets a real
        // `#version 300 es` shape shader pair (guaranteed to work, no extension
        // needed); WebGL1 keeps the ESSL 1.00 shader gated on the extension being
        // present, falling back to a hard (non-AA) edge otherwise.
        const isWebGL2 = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;
        let shapeVertex: string;
        let shapeFragment: string;
        if (isWebGL2) {
            shapeVertex = SHAPE_VERTEX_SHADER_300;
            shapeFragment = SHAPE_FRAGMENT_SHADER_AA_300;
        } else if (gl.getExtension("OES_standard_derivatives")) {
            shapeVertex = SHAPE_VERTEX_SHADER;
            shapeFragment = shapeFragmentShaderAA();
        } else {
            shapeVertex = SHAPE_VERTEX_SHADER;
            shapeFragment = SHAPE_FRAGMENT_SHADER_HARD;
        }

        const shapeProgram = this.createProgram(shapeVertex, shapeFragment);
        this.shape = {
            program: shapeProgram,
            a_position: gl.getAttribLocation(shapeProgram, "a_position"),
            a_local: gl.getAttribLocation(shapeProgram, "a_local"),
            a_halfSize: gl.getAttribLocation(shapeProgram, "a_halfSize"),
            a_radius: gl.getAttribLocation(shapeProgram, "a_radius"),
            a_color: gl.getAttribLocation(shapeProgram, "a_color"),
            a_gradT: gl.getAttribLocation(shapeProgram, "a_gradT"),
            a_gradRow: gl.getAttribLocation(shapeProgram, "a_gradRow"),
            u_resolution: gl.getUniformLocation(shapeProgram, "u_resolution"),
            u_ramp: gl.getUniformLocation(shapeProgram, "u_ramp"),
            u_rampRows: gl.getUniformLocation(shapeProgram, "u_rampRows"),
        };

        const lineProgram = this.createProgram(LINE_VERTEX_SHADER, LINE_FRAGMENT_SHADER);
        this.line = {
            program: lineProgram,
            a_position: gl.getAttribLocation(lineProgram, "a_position"),
            a_color: gl.getAttribLocation(lineProgram, "a_color"),
            a_gradT: gl.getAttribLocation(lineProgram, "a_gradT"),
            a_gradRow: gl.getAttribLocation(lineProgram, "a_gradRow"),
            u_resolution: gl.getUniformLocation(lineProgram, "u_resolution"),
            u_ramp: gl.getUniformLocation(lineProgram, "u_ramp"),
            u_rampRows: gl.getUniformLocation(lineProgram, "u_rampRows"),
        };

        const textureProgram = this.createProgram(TEXTURE_VERTEX_SHADER, TEXTURE_FRAGMENT_SHADER);
        this.texture = {
            program: textureProgram,
            a_position: gl.getAttribLocation(textureProgram, "a_position"),
            a_texcoord: gl.getAttribLocation(textureProgram, "a_texcoord"),
            u_resolution: gl.getUniformLocation(textureProgram, "u_resolution"),
            u_texture: gl.getUniformLocation(textureProgram, "u_texture"),
            u_alpha: gl.getUniformLocation(textureProgram, "u_alpha"),
        };

        this.shapeBuffer = this.createBuffer();
        this.lineBuffer = this.createBuffer();
        this.textureBuffer = this.createBuffer();

        gl.enable(gl.BLEND);
        // Separate alpha blend keeps destination alpha at a_s + a_d(1-a_s); plain
        // blendFunc would square the source alpha in the alpha channel, leaving the
        // (alpha: true) canvas partially transparent under translucent/AA pixels.
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        // Texcoords map screen-top to v=0, which already matches the top row of an
        // uploaded image, so the source must NOT be flipped on upload.
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    }

    /**
     * Update the drawing resolution.
     * @param physicalWidth Backing store width (CSS width * dpr).
     * @param physicalHeight Backing store height (CSS height * dpr).
     * @param cssWidth Logical width used for vertex coordinates.
     * @param cssHeight Logical height used for vertex coordinates.
     */
    setSize(physicalWidth: number, physicalHeight: number, cssWidth: number, cssHeight: number) {
        this.cssWidth = cssWidth;
        this.cssHeight = cssHeight;
        this.dpr = cssHeight > 0 ? physicalHeight / cssHeight : 1;
        this.gl.viewport(0, 0, physicalWidth, physicalHeight);
    }

    /**
     * Confine drawing to a rectangle given in CSS pixels with a top-left
     * origin — the space every other coordinate here uses.
     *
     * The scissor box is neither: it is device pixels measured from the
     * BOTTOM, so both conversions happen here rather than at each call site.
     * Scissor is global GL state, outside any save/restore stack, so callers
     * must pair this with {@link clearScissor}.
     */
    setScissor(x: number, y: number, width: number, height: number) {
        const gl = this.gl;
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(
            Math.round(x * this.dpr),
            Math.round((this.cssHeight - (y + height)) * this.dpr),
            Math.max(0, Math.round(width * this.dpr)),
            Math.max(0, Math.round(height * this.dpr)),
        );
    }

    /** Release {@link setScissor}. */
    clearScissor() {
        this.gl.disable(this.gl.SCISSOR_TEST);
    }

    /** Clear the framebuffer with a background color. */
    clear(color: RGBA) {
        const gl = this.gl;
        gl.clearColor(color[0], color[1], color[2], color[3]);
        // Stencil is zeroed by each fillPath cover pass; clearing it here
        // too keeps a failed/interrupted frame from leaking winding bits.
        gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    }

    // ─── Gradient ramps ───

    /**
     * Start a frame: the one point where the ramp atlas may drop rows.
     *
     * A row handed out by {@link rampRow} can still be referenced by shapes
     * a draw call has queued but not flushed yet, so reusing it mid-frame
     * would paint those shapes with another gradient. Rows are kept across
     * frames, because a scene's gradients rarely change. The atlas is
     * rebuilt on demand once it holds more than the soft cap and more than
     * twice what the last frame used: that bounds memory for an app that
     * keeps minting gradients (animated stops, a panned map of per-cell
     * ramps), while a scene that shows many gradients every frame keeps its
     * rows instead of re-rasterizing and re-uploading them each frame.
     */
    beginFrame() {
        if (this.rampRows.size > Math.max(RAMP_ROWS_SOFT_CAP, 2 * this.rampRowsInFrame)) {
            this.rampRows.clear();
            if (this.rampPixels.length > RAMP_ROWS_SOFT_CAP * RAMP_ROW_BYTES) {
                this.rampPixels = new Uint8Array(RAMP_ROWS_SOFT_CAP * RAMP_ROW_BYTES);
            }
        }
        this.rampFrame++;
        this.rampRowsInFrame = 0;
    }

    /**
     * Register a color ramp and get back its row in the atlas.
     *
     * Rows are keyed by the stops alone, so the texture only uploads when a
     * new ramp shows up. Within a frame the atlas only grows, up to
     * {@link maxRampRows}. A frame that needs more distinct ramps than that
     * restarts the atlas mid-frame; `beforeReset` runs first, so the caller
     * can draw the shapes it has queued against the current rows. A caller
     * that draws each fill immediately has nothing to flush.
     */
    rampRow(stops: readonly RampStop[], beforeReset?: () => void): number {
        const key = rampKey(stops);
        const existing = this.rampRows.get(key);
        if (existing !== undefined) {
            if (existing.frame !== this.rampFrame) {
                existing.frame = this.rampFrame;
                this.rampRowsInFrame++;
            }
            return existing.row;
        }

        if (this.rampRows.size >= this.maxRampRows) {
            beforeReset?.();
            this.rampRows.clear();
            this.rampRowsInFrame = 0;
        }

        const row = this.rampRows.size;
        this.rampRows.set(key, { row, frame: this.rampFrame });
        this.rampRowsInFrame++;

        this.ensureRampCapacity(row + 1);
        this.writeRamp(row, stops);
        this.rampDirtyFrom = Math.min(this.rampDirtyFrom, row);
        return row;
    }

    /** Grow the CPU atlas by doubling, so it stays a power of two rows. */
    private ensureRampCapacity(rows: number) {
        const needed = rows * RAMP_ROW_BYTES;
        if (this.rampPixels.length >= needed) {
            return;
        }
        let capacity = this.rampPixels.length;
        while (capacity < needed) {
            capacity *= 2;
        }
        const grown = new Uint8Array(capacity);
        grown.set(this.rampPixels);
        this.rampPixels = grown;
    }

    /** Rasterize one ramp into its atlas row. */
    private writeRamp(row: number, stops: readonly RampStop[]) {
        const base = row * RAMP_ROW_BYTES;

        // An empty ramp paints nothing, matching the Canvas2D and Skia
        // behavior for a gradient with no stops.
        if (stops.length === 0) {
            this.rampPixels.fill(0, base, base + RAMP_ROW_BYTES);
            return;
        }

        let next = 0;
        for (let i = 0; i < RAMP_WIDTH; i++) {
            const t = i / (RAMP_WIDTH - 1);
            while (next < stops.length && stops[next].offset < t) {
                next++;
            }

            let color: RGBA;
            if (next === 0) {
                color = stops[0].color;
            } else if (next >= stops.length) {
                color = stops[stops.length - 1].color;
            } else {
                const before = stops[next - 1];
                const after = stops[next];
                const span = after.offset - before.offset;
                // Coincident stops are a hard break: take the later color
                const k = span <= 0 ? 1 : (t - before.offset) / span;
                color = [
                    before.color[0] + (after.color[0] - before.color[0]) * k,
                    before.color[1] + (after.color[1] - before.color[1]) * k,
                    before.color[2] + (after.color[2] - before.color[2]) * k,
                    before.color[3] + (after.color[3] - before.color[3]) * k,
                ];
            }

            const o = base + i * 4;
            this.rampPixels[o] = Math.round(color[0] * 255);
            this.rampPixels[o + 1] = Math.round(color[1] * 255);
            this.rampPixels[o + 2] = Math.round(color[2] * 255);
            this.rampPixels[o + 3] = Math.round(color[3] * 255);
        }
    }

    /**
     * Bind the atlas to texture unit 1 for the given program. Unit 0 stays
     * with the image program, so a gradient fill never disturbs it.
     */
    private bindRamps(u_ramp: WebGLUniformLocation | null, u_rampRows: WebGLUniformLocation | null) {
        const gl = this.gl;
        // A power-of-two height keeps (row + 0.5) / height exact at mediump
        // (see RAMP_ROWS_HARD_CAP), and lets the atlas grow by sub-uploads.
        const used = this.rampRows.size;
        const rows = ceilPowerOfTwo(Math.max(1, used));

        if (!this.rampTexture) {
            this.rampTexture = gl.createTexture();
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, this.rampTexture);
            // Linear along the ramp, clamped at both ends: the shader already
            // clamps t, so the edge texels are what an out-of-range t gets.
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        } else {
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, this.rampTexture);
        }

        if (rows !== this.rampTextureRows) {
            this.ensureRampCapacity(rows);
            const pixels = this.rampPixels.subarray(0, rows * RAMP_ROW_BYTES);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, RAMP_WIDTH, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            this.rampTextureRows = rows;
        } else if (this.rampDirtyFrom < used) {
            // Same height: upload only the rows written since the last bind,
            // so an atlas filling up one fill at a time is not resent whole.
            const from = this.rampDirtyFrom;
            const pixels = this.rampPixels.subarray(from * RAMP_ROW_BYTES, used * RAMP_ROW_BYTES);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, from, RAMP_WIDTH, used - from, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        }
        this.rampDirtyFrom = Infinity;

        gl.uniform1i(u_ramp, 1);
        gl.uniform1f(u_rampRows, rows);
        gl.activeTexture(gl.TEXTURE0);
    }

    // ─── Shapes ───

    drawShapes(shapes: ShapeInstance[]) {
        if (shapes.length === 0) {
            return;
        }
        const gl = this.gl;

        const data = new Float32Array(shapes.length * 6 * SHAPE_FLOATS_PER_VERTEX);
        let o = 0;

        for (const s of shapes) {
            const pad = 1; // 1px skirt so the anti-aliased edge is not clipped
            const hw = s.halfW + pad;
            const hh = s.halfH + pad;
            const cos = Math.cos(s.rotation);
            const sin = Math.sin(s.rotation);

            // Local (unrotated) corner offsets, CCW: TL, TR, BR, BL
            const corners = [
                [-hw, -hh],
                [hw, -hh],
                [hw, hh],
                [-hw, hh],
            ];

            // The gradient axis lives in this same local frame, so t comes
            // from the unrotated corner and the ramp turns with the shape.
            const grad = s.gradient;
            const cornerT = grad ? boundedGradientT(grad.axis, corners, this.gradientTLimit()) : undefined;
            const verts: number[][] = [];
            for (const [i, [lx, ly]] of corners.entries()) {
                const px = s.cx + lx * cos - ly * sin;
                const py = s.cy + lx * sin + ly * cos;
                verts.push([px, py, lx, ly, cornerT ? cornerT[i] : 0]);
            }

            // Two triangles: TL, TR, BR and TL, BR, BL
            const order = [0, 1, 2, 0, 2, 3];
            for (const i of order) {
                const [px, py, lx, ly, gradT] = verts[i];
                data[o++] = px;
                data[o++] = py;
                data[o++] = lx;
                data[o++] = ly;
                data[o++] = s.halfW;
                data[o++] = s.halfH;
                // Shader corner order: (bottomRight, topRight, bottomLeft, topLeft)
                data[o++] = s.radius[2];
                data[o++] = s.radius[1];
                data[o++] = s.radius[3];
                data[o++] = s.radius[0];
                data[o++] = s.color[0];
                data[o++] = s.color[1];
                data[o++] = s.color[2];
                data[o++] = s.color[3];
                data[o++] = gradT;
                data[o++] = grad ? grad.row : NO_GRADIENT;
            }
        }

        gl.useProgram(this.shape.program);
        gl.uniform2f(this.shape.u_resolution, this.cssWidth, this.cssHeight);
        this.bindRamps(this.shape.u_ramp, this.shape.u_rampRows);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.shapeBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);

        const stride = SHAPE_FLOATS_PER_VERTEX * 4;
        this.enableAttrib(this.shape.a_position, 2, stride, 0);
        this.enableAttrib(this.shape.a_local, 2, stride, 2 * 4);
        this.enableAttrib(this.shape.a_halfSize, 2, stride, 4 * 4);
        this.enableAttrib(this.shape.a_radius, 4, stride, 6 * 4);
        this.enableAttrib(this.shape.a_color, 4, stride, 10 * 4);
        this.enableAttrib(this.shape.a_gradT, 1, stride, 14 * 4);
        this.enableAttrib(this.shape.a_gradRow, 1, stride, 15 * 4);

        gl.drawArrays(gl.TRIANGLES, 0, shapes.length * 6);

        this.disableAttrib(this.shape.a_position);
        this.disableAttrib(this.shape.a_local);
        this.disableAttrib(this.shape.a_halfSize);
        this.disableAttrib(this.shape.a_radius);
        this.disableAttrib(this.shape.a_color);
        this.disableAttrib(this.shape.a_gradT);
        this.disableAttrib(this.shape.a_gradRow);
    }

    /** Cached {@link maxVertexGradientT} for this context's mediump floats. */
    private vertexGradientTLimit?: number;

    private gradientTLimit(): number {
        if (this.vertexGradientTLimit === undefined) {
            const gl = this.gl;
            const format = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.MEDIUM_FLOAT);
            this.vertexGradientTLimit = maxVertexGradientT(format?.rangeMax);
        }
        return this.vertexGradientTLimit;
    }

    // ─── Lines ───

    drawLines(lines: LineInstance[]) {
        if (lines.length === 0) {
            return;
        }
        const gl = this.gl;

        const data = new Float32Array(lines.length * 6 * LINE_FLOATS_PER_VERTEX);
        let o = 0;

        for (const l of lines) {
            let dx = l.x2 - l.x1;
            let dy = l.y2 - l.y1;
            const len = Math.hypot(dx, dy) || 1;
            dx /= len;
            dy /= len;
            const half = Math.max(l.width, 0.5) / 2;
            // Perpendicular offset
            const nx = -dy * half;
            const ny = dx * half;
            const start = l.startOffset ?? { x: nx, y: ny };
            const end = l.endOffset ?? { x: nx, y: ny };

            const corners = [
                [l.x1 + start.x, l.y1 + start.y],
                [l.x1 - start.x, l.y1 - start.y],
                [l.x2 + end.x, l.y2 + end.y],
                [l.x2 - end.x, l.y2 - end.y],
            ];

            const order = [0, 1, 2, 1, 3, 2];
            for (const i of order) {
                data[o++] = corners[i][0];
                data[o++] = corners[i][1];
                data[o++] = l.color[0];
                data[o++] = l.color[1];
                data[o++] = l.color[2];
                data[o++] = l.color[3];
                data[o++] = 0;
                // Strokes are solid: gradients are a fill-only feature
                data[o++] = NO_GRADIENT;
            }
        }

        gl.useProgram(this.line.program);
        gl.uniform2f(this.line.u_resolution, this.cssWidth, this.cssHeight);
        this.bindRamps(this.line.u_ramp, this.line.u_rampRows);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);

        const stride = LINE_FLOATS_PER_VERTEX * 4;
        this.enableAttrib(this.line.a_position, 2, stride, 0);
        this.enableAttrib(this.line.a_color, 4, stride, 2 * 4);
        this.enableAttrib(this.line.a_gradT, 1, stride, 6 * 4);
        this.enableAttrib(this.line.a_gradRow, 1, stride, 7 * 4);

        // A wide stroke can cover its own interior (e.g. a corner radius less
        // than half the width). Mark the first fragment of each translucent
        // contour in stencil so overlapping triangles do not blend again.
        // Opaque contours and ordinary lines still share one draw batch.
        let start = 0;
        while (start < lines.length) {
            const group = lines[start].color[3] < 1 ? lines[start].strokeGroup : undefined;
            let end = start + 1;
            while (
                end < lines.length &&
                (group ? lines[end].strokeGroup === group : !(lines[end].strokeGroup && lines[end].color[3] < 1))
            ) {
                end++;
            }
            if (group) {
                gl.enable(gl.STENCIL_TEST);
                gl.stencilFunc(gl.EQUAL, 0, 0xff);
                gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
            }
            gl.drawArrays(gl.TRIANGLES, start * 6, (end - start) * 6);
            if (group) {
                gl.clear(gl.STENCIL_BUFFER_BIT);
                gl.disable(gl.STENCIL_TEST);
            }
            start = end;
        }

        this.disableAttrib(this.line.a_position);
        this.disableAttrib(this.line.a_color);
        this.disableAttrib(this.line.a_gradT);
        this.disableAttrib(this.line.a_gradRow);
    }

    // ─── Path fills ───

    /**
     * Raw flat-color triangle draw, interleaved as [x, y, r, g, b, a].
     * Reuses the line pipeline's program (positions + colors, no instancing).
     */
    private flatTriangles(data: Float32Array, vertexCount: number) {
        if (vertexCount === 0) {
            return;
        }
        const gl = this.gl;

        gl.useProgram(this.line.program);
        gl.uniform2f(this.line.u_resolution, this.cssWidth, this.cssHeight);
        this.bindRamps(this.line.u_ramp, this.line.u_rampRows);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);

        const stride = LINE_FLOATS_PER_VERTEX * 4;
        this.enableAttrib(this.line.a_position, 2, stride, 0);
        this.enableAttrib(this.line.a_color, 4, stride, 2 * 4);
        this.enableAttrib(this.line.a_gradT, 1, stride, 6 * 4);
        this.enableAttrib(this.line.a_gradRow, 1, stride, 7 * 4);

        gl.drawArrays(gl.TRIANGLES, 0, vertexCount);

        this.disableAttrib(this.line.a_position);
        this.disableAttrib(this.line.a_color);
        this.disableAttrib(this.line.a_gradT);
        this.disableAttrib(this.line.a_gradRow);
    }

    /**
     * Fill one or more closed outlines (implicitly closed rings of CSS-pixel
     * points) under an exact nonzero or even-odd fill rule via two-pass
     * stencil-then-cover — the same result Canvas2D `fill()` produces,
     * including self-intersecting outlines and multi-subpath holes, with no
     * triangulation library:
     *
     * 1. Per ring, a triangle fan from its first vertex writes each pixel's
     *    winding into the stencil buffer (color writes off): INCR/DECR by
     *    triangle facing for nonzero, INVERT for even-odd parity. Winding
     *    accumulates ACROSS rings, so an opposite-wound (nonzero) or
     *    overlapping (even-odd) inner ring punches a hole.
     * 2. A bounding-box quad paints the fill color wherever the stencil
     *    matches the rule, zeroing the stencil as it covers so the next
     *    fill starts clean. Each covered pixel is painted exactly once, so
     *    translucent fills show no self-overlap seams.
     */
    fillPath(rings: Coords[][], color: RGBA, evenOdd: boolean, gradient?: ShapeGradient) {
        const gl = this.gl;

        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        let anyRing = false;

        // Pass 1: winding → stencil, color writes off.
        gl.enable(gl.STENCIL_TEST);
        gl.colorMask(false, false, false, false);
        gl.stencilFunc(gl.ALWAYS, 0, 0xff);
        if (evenOdd) {
            gl.stencilOp(gl.KEEP, gl.KEEP, gl.INVERT);
        } else {
            gl.stencilOpSeparate(gl.FRONT, gl.KEEP, gl.KEEP, gl.INCR_WRAP);
            gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.KEEP, gl.DECR_WRAP);
        }

        for (const ring of rings) {
            const n = ring.length;
            if (n < 3) {
                continue;
            }
            anyRing = true;
            for (const p of ring) {
                if (p.x < minX) {
                    minX = p.x;
                }
                if (p.y < minY) {
                    minY = p.y;
                }
                if (p.x > maxX) {
                    maxX = p.x;
                }
                if (p.y > maxY) {
                    maxY = p.y;
                }
            }
            // Fan triangles (anchor, v[i], v[i+1]); edges touching the anchor
            // form zero-area triangles elsewhere and contribute no winding.
            const fanVerts = (n - 2) * 3;
            const fan = new Float32Array(fanVerts * LINE_FLOATS_PER_VERTEX);
            const anchor = ring[0];
            let o = 0;
            for (let i = 1; i < n - 1; i++) {
                for (const p of [anchor, ring[i], ring[i + 1]]) {
                    fan[o++] = p.x;
                    fan[o++] = p.y;
                    fan[o++] = color[0];
                    fan[o++] = color[1];
                    fan[o++] = color[2];
                    fan[o++] = color[3];
                    // Pass 1 writes winding with color writes off, so this
                    // pass never samples the ramp.
                    fan[o++] = 0;
                    fan[o++] = NO_GRADIENT;
                }
            }
            this.flatTriangles(fan, fanVerts);
        }

        if (!anyRing) {
            gl.colorMask(true, true, true, true);
            gl.disable(gl.STENCIL_TEST);
            return;
        }

        // Pass 2: cover the bbox where the stencil matches the rule.
        gl.colorMask(true, true, true, true);
        if (evenOdd) {
            gl.stencilFunc(gl.EQUAL, 1, 0x01);
        } else {
            gl.stencilFunc(gl.NOTEQUAL, 0, 0xff);
        }
        gl.stencilOp(gl.ZERO, gl.ZERO, gl.ZERO);

        const quad = new Float32Array(6 * LINE_FLOATS_PER_VERTEX);
        const cover = [
            [minX, minY],
            [maxX, minY],
            [minX, maxY],
            [minX, maxY],
            [maxX, minY],
            [maxX, maxY],
        ];
        // The cover quad is in screen space and unrotated, so the axis it
        // is projected against is screen space too.
        const coverT = gradient ? boundedGradientT(gradient.axis, cover, this.gradientTLimit()) : undefined;
        let o = 0;
        for (const [i, [x, y]] of cover.entries()) {
            quad[o++] = x;
            quad[o++] = y;
            quad[o++] = color[0];
            quad[o++] = color[1];
            quad[o++] = color[2];
            quad[o++] = color[3];
            quad[o++] = coverT ? coverT[i] : 0;
            quad[o++] = gradient ? gradient.row : NO_GRADIENT;
        }
        this.flatTriangles(quad, 6);

        gl.disable(gl.STENCIL_TEST);
    }

    // ─── Images ───

    /**
     * Draw textured quads. Consecutive items sharing the same texture and alpha
     * collapse into a single buffer upload and draw call, so callers should keep
     * items with the same texture grouped together. Paint order is preserved.
     */
    drawImages(items: ImageInstance[]) {
        if (items.length === 0) {
            return;
        }
        const gl = this.gl;

        gl.useProgram(this.texture.program);
        gl.uniform2f(this.texture.u_resolution, this.cssWidth, this.cssHeight);
        gl.uniform1i(this.texture.u_texture, 0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.textureBuffer);

        const stride = TEXTURE_FLOATS_PER_VERTEX * 4;
        this.enableAttrib(this.texture.a_position, 2, stride, 0);
        this.enableAttrib(this.texture.a_texcoord, 2, stride, 2 * 4);

        const order = [0, 1, 2, 0, 2, 3];

        let start = 0;
        while (start < items.length) {
            const { texture, alpha } = items[start];
            let end = start + 1;
            while (end < items.length && items[end].texture === texture && items[end].alpha === alpha) {
                end++;
            }

            const count = end - start;
            const data = new Float32Array(count * 6 * TEXTURE_FLOATS_PER_VERTEX);
            let o = 0;

            for (let idx = start; idx < end; idx++) {
                const item = items[idx];
                const cx = item.x + item.w / 2;
                const cy = item.y + item.h / 2;
                const hw = item.w / 2;
                const hh = item.h / 2;
                const cos = Math.cos(item.rotation);
                const sin = Math.sin(item.rotation);

                // Corner local offsets with their texcoords. Screen-top maps to v0,
                // matching the top row of the (un-flipped) uploaded image. The UV
                // rect defaults to the full texture; sprite frames narrow it.
                const u0 = item.u0 ?? 0;
                const v0 = item.v0 ?? 0;
                const u1 = item.u1 ?? 1;
                const v1 = item.v1 ?? 1;
                const corners = [
                    [-hw, -hh, u0, v0],
                    [hw, -hh, u1, v0],
                    [hw, hh, u1, v1],
                    [-hw, hh, u0, v1],
                ];

                for (const i of order) {
                    const [lx, ly, u, v] = corners[i];
                    data[o++] = cx + lx * cos - ly * sin;
                    data[o++] = cy + lx * sin + ly * cos;
                    data[o++] = u;
                    data[o++] = v;
                }
            }

            gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
            gl.uniform1f(this.texture.u_alpha, alpha);
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.drawArrays(gl.TRIANGLES, 0, count * 6);

            start = end;
        }

        this.disableAttrib(this.texture.a_position);
        this.disableAttrib(this.texture.a_texcoord);
    }

    /**
     * Upload `source` into the currently bound texture. Returns false when the
     * source is origin-tainted: WebGL refuses those with a SecurityError, and
     * one un-CORS-able tile must not take down the whole frame, so the caller
     * skips drawing it instead. Warned about once per source to avoid flooding
     * the console on every repaint.
     */
    private uploadTexture(source: TexImageSource): boolean {
        const gl = this.gl;
        try {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
            return true;
        } catch (err) {
            // Only tainting is recoverable. Browsers report it as a SecurityError
            // DOMException, but match on the name alone so non-DOM WebGL hosts
            // are covered too; anything else (context loss, a bad argument) is a
            // real bug and must surface instead of being silently skipped.
            if ((err as { name?: string } | null | undefined)?.name !== "SecurityError") {
                throw err;
            }
            if (!this.taintedSources.has(source)) {
                this.taintedSources.add(source);
                console.error(
                    "WebGL cannot draw this image because it is not CORS-clean. Serve it with an Access-Control-Allow-Origin header, or load it through a renderer whose crossOrigin option is set.",
                    source,
                    err,
                );
            }
            return false;
        }
    }

    /** Whether image textures are sampled smoothly (LINEAR) or with hard pixel edges (NEAREST). */
    private imageSmoothing = true;

    /**
     * Switch every image texture, live and future, between smooth and
     * hard-edged sampling. Call it between frames, before anything is drawn.
     * Cheap to call every frame: it only touches the GPU when the value changes.
     */
    setImageSmoothing(enabled: boolean) {
        if (enabled === this.imageSmoothing) {
            return;
        }
        this.imageSmoothing = enabled;
        const gl = this.gl;
        for (const entry of this.liveTextures) {
            gl.bindTexture(gl.TEXTURE_2D, entry.texture);
            this.applyImageFilter();
        }
    }

    /** Set the sampling filter of the bound image texture. */
    private applyImageFilter() {
        const gl = this.gl;
        const filter = this.imageSmoothing ? gl.LINEAR : gl.NEAREST;
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    }

    /**
     * Get (or lazily upload) a texture for an image source. Returns null if the
     * source has no dimensions yet (e.g. an image that has not loaded) or if it
     * is origin-tainted and cannot be uploaded. If the source's dimensions
     * changed since upload (e.g. a resized canvas or a swapped img src), its
     * pixels are re-uploaded automatically; same-size content mutations require
     * {@link invalidateTexture}.
     */
    getTexture(source: TexImageSource): WebGLTexture | null {
        const width = (source as { width?: number }).width ?? 0;
        const height = (source as { height?: number }).height ?? 0;
        if (!width || !height) {
            return null;
        }

        // Tainting never resolves on its own, so don't re-throw once per frame.
        if (this.taintedSources.has(source)) {
            return null;
        }

        const gl = this.gl;
        const existing = this.textures.get(source);
        if (existing) {
            if (existing.width === width && existing.height === height) {
                return existing.texture;
            }
            // Re-upload into the same texture, so the entry and its single
            // registration stay as they are.
            gl.bindTexture(gl.TEXTURE_2D, existing.texture);
            if (!this.uploadTexture(source)) {
                this.releaseTexture(source, existing);
                return null;
            }
            existing.width = width;
            existing.height = height;
            return existing.texture;
        }

        const texture = gl.createTexture();
        if (!texture) {
            return null;
        }

        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        this.applyImageFilter();
        if (!this.uploadTexture(source)) {
            gl.deleteTexture(texture);
            return null;
        }

        const entry: TextureEntry = { texture, width, height };
        this.textures.set(source, entry);
        this.liveTextures.add(entry);
        this.textureRegistry.register(source, entry, entry);
        return texture;
    }

    /** Drop the cached texture for a source so the next draw re-uploads its pixels. */
    invalidateTexture(source: TexImageSource) {
        // A tainted source has no cached entry, so clear the mark before bailing
        // out below; this is the only way to make it retry.
        this.taintedSources.delete(source);

        const entry = this.textures.get(source);
        if (!entry) {
            return;
        }
        this.releaseTexture(source, entry);
    }

    /**
     * Delete a cached texture now and forget its entry everywhere, so a
     * later cleanup for the same source cannot delete it a second time.
     */
    private releaseTexture(source: TexImageSource, entry: TextureEntry) {
        this.gl.deleteTexture(entry.texture);
        this.textures.delete(source);
        this.liveTextures.delete(entry);
        this.textureRegistry.unregister(entry);
    }

    /** Release all GPU resources. */
    dispose() {
        const gl = this.gl;
        for (const entry of this.liveTextures) {
            gl.deleteTexture(entry.texture);
            this.textureRegistry.unregister(entry);
        }
        this.liveTextures.clear();
        this.textures = new WeakMap();
        if (this.rampTexture) {
            gl.deleteTexture(this.rampTexture);
            this.rampTexture = null;
            this.rampTextureRows = 0;
        }
        gl.deleteBuffer(this.shapeBuffer);
        gl.deleteBuffer(this.lineBuffer);
        gl.deleteBuffer(this.textureBuffer);
        gl.deleteProgram(this.shape.program);
        gl.deleteProgram(this.line.program);
        gl.deleteProgram(this.texture.program);
    }

    // ─── Internal helpers ───

    private enableAttrib(location: number, size: number, stride: number, offset: number) {
        if (location < 0) {
            return;
        }
        const gl = this.gl;
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset);
    }

    private disableAttrib(location: number) {
        if (location < 0) {
            return;
        }
        this.gl.disableVertexAttribArray(location);
    }

    private createBuffer(): WebGLBuffer {
        const buffer = this.gl.createBuffer();
        if (!buffer) {
            throw new Error("WebGL: failed to create vertex buffer");
        }
        return buffer;
    }

    private createProgram(vertexSource: string, fragmentSource: string): WebGLProgram {
        const gl = this.gl;
        const vertex = this.compileShader(gl.VERTEX_SHADER, vertexSource);
        const fragment = this.compileShader(gl.FRAGMENT_SHADER, fragmentSource);

        const program = gl.createProgram();
        if (!program) {
            throw new Error("WebGL: failed to create program");
        }

        gl.attachShader(program, vertex);
        gl.attachShader(program, fragment);
        gl.linkProgram(program);

        // Shaders can be flagged for deletion once linked.
        gl.deleteShader(vertex);
        gl.deleteShader(fragment);

        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            const log = gl.getProgramInfoLog(program);
            gl.deleteProgram(program);
            throw new Error(`WebGL: program link failed: ${log ?? "unknown error"}`);
        }

        return program;
    }

    private compileShader(type: number, source: string): WebGLShader {
        const gl = this.gl;
        const shader = gl.createShader(type);
        if (!shader) {
            throw new Error("WebGL: failed to create shader");
        }

        gl.shaderSource(shader, source);
        gl.compileShader(shader);

        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            const log = gl.getShaderInfoLog(shader);
            gl.deleteShader(shader);
            throw new Error(`WebGL: shader compile failed: ${log ?? "unknown error"}`);
        }

        return shader;
    }
}
