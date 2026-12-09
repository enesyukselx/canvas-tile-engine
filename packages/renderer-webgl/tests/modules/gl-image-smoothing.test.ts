import { describe, expect, it } from "vitest";
import { GLRenderer } from "../../src/modules/gl/GLRenderer";

const TEXTURE_MIN_FILTER = 0x2801;
const TEXTURE_MAG_FILTER = 0x2800;
const NEAREST = 0x2600;
const LINEAR = 0x2601;

/** A permissive GL stub that keeps the sampling filters set on each texture. */
function makeFakeGL() {
    const filters = new Map<object, Record<number, number>>();
    let bound: object | null = null;
    const overrides: Record<string, unknown> = {
        TEXTURE_MIN_FILTER,
        TEXTURE_MAG_FILTER,
        NEAREST,
        LINEAR,
        getExtension: () => null,
        createTexture: () => ({}),
        bindTexture: (_target: number, texture: object | null) => {
            bound = texture;
        },
        texParameteri: (_target: number, name: number, value: number) => {
            if (bound) {
                filters.set(bound, { ...filters.get(bound), [name]: value });
            }
        },
    };
    const target: Record<string, unknown> = {};
    const gl = new Proxy(target, {
        get(_t, prop: string) {
            if (prop in overrides) {
                return overrides[prop];
            }
            return (target[prop] ??= () => ({}));
        },
    });
    const filterOf = (texture: WebGLTexture | null) => {
        const set = filters.get(texture as object) ?? {};
        return [set[TEXTURE_MIN_FILTER], set[TEXTURE_MAG_FILTER]];
    };
    return { gl: gl as unknown as WebGLRenderingContext, filterOf };
}

const image = () => ({ width: 8, height: 8 }) as unknown as TexImageSource;

describe("GLRenderer image smoothing", () => {
    it("samples image textures linearly by default", () => {
        const { gl, filterOf } = makeFakeGL();
        const renderer = new GLRenderer(gl);

        expect(filterOf(renderer.getTexture(image()))).toEqual([LINEAR, LINEAR]);
    });

    it("switches live textures and uploads new ones with hard pixel edges", () => {
        const { gl, filterOf } = makeFakeGL();
        const renderer = new GLRenderer(gl);
        const before = renderer.getTexture(image());

        renderer.setImageSmoothing(false);
        const after = renderer.getTexture(image());

        expect(filterOf(before)).toEqual([NEAREST, NEAREST]);
        expect(filterOf(after)).toEqual([NEAREST, NEAREST]);

        renderer.setImageSmoothing(true);
        expect(filterOf(before)).toEqual([LINEAR, LINEAR]);
        expect(filterOf(after)).toEqual([LINEAR, LINEAR]);
    });
});
