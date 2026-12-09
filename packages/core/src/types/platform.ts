/**
 * Look up an optional platform constructor without referencing a DOM-only type.
 * This is evaluated against the consumer's libs: browser projects keep their
 * exact DOM defaults, while Node/native projects need no DOM declarations.
 * It does not declare globals or require those constructors at runtime.
 */
type GlobalInstance<Name extends string, Fallback = unknown> = typeof globalThis extends {
    [Key in Name]: { prototype: infer Instance };
}
    ? Instance
    : Fallback;

export type DefaultMount = GlobalInstance<"HTMLDivElement">;
export type DefaultImage = GlobalInstance<"HTMLImageElement">;
/**
 * What `drawImage` accepts for an engine whose image type is `TImage`. On the
 * web (`HTMLImageElement`) that is also a canvas, an `OffscreenCanvas` or an
 * `ImageBitmap`, so an app can paint its own pixels (a pixel-art bitmap, a
 * generated texture) and draw them as one image. Other platforms take their
 * image type as is.
 */
export type ImageSource<TImage = DefaultImage> =
    TImage extends GlobalInstance<"HTMLImageElement", never>
        ?
              | TImage
              | GlobalInstance<"HTMLCanvasElement", never>
              | GlobalInstance<"OffscreenCanvas", never>
              | GlobalInstance<"ImageBitmap", never>
        : TImage;
export type BrowserElement = GlobalInstance<"HTMLElement", never>;
export type BrowserCanvas = GlobalInstance<"HTMLCanvasElement", never>;
