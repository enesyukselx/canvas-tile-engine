import { useEffect, useRef } from "react";
import type { CanvasTileEngineConfig, Coords } from "@canvas-tile-engine/core";

const isDev = () =>
    typeof process !== "undefined" && process.env.NODE_ENV !== "production";

/** Structural equality for plain config data (objects, arrays, primitives). */
function sameValue(a: unknown, b: unknown): boolean {
    if (Object.is(a, b)) {
        return true;
    }
    if (
        typeof a !== "object" ||
        typeof b !== "object" ||
        a === null ||
        b === null
    ) {
        return false;
    }
    if (Array.isArray(a) !== Array.isArray(b)) {
        return false;
    }
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) {
        return false;
    }
    return keysA.every(
        (key) =>
            Object.prototype.hasOwnProperty.call(b, key) &&
            sameValue(
                (a as Record<string, unknown>)[key],
                (b as Record<string, unknown>)[key],
            ),
    );
}

/** Top-level config keys whose value differs between two configs. */
function changedKeys(
    before: CanvasTileEngineConfig,
    after: CanvasTileEngineConfig,
): string[] {
    const a = before as unknown as Record<string, unknown>;
    const b = after as unknown as Record<string, unknown>;
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
        (key) => !sameValue(a[key], b[key]),
    );
}

/**
 * Dev only: warn when `config` or `center` changes after the engine was
 * created. Both are read once on creation, so a later change is silently
 * ignored, which looks like a broken prop to anyone expecting React's usual
 * reactivity. Values are compared structurally, so a new inline object with
 * the same content (`config={{ ... }}` on every render) stays quiet. Each prop
 * is reported once per mounted component; a `key` remount starts over.
 *
 * `renderer` is deliberately not checked: an inline `new RendererCanvas()` is
 * the documented usage and has a new identity on every render.
 *
 * @param created Whether the engine exists yet. Until then the latest props
 * are still the ones the engine will be created from (React Native creates it
 * on first layout, not on mount), so they only move the baseline.
 */
export function useMountOnlyPropsWarning(
    config: CanvasTileEngineConfig,
    center: Coords,
    created: boolean,
): void {
    const baseline = useRef({ config, center });
    const warned = useRef({ config: false, center: false });

    useEffect(() => {
        if (!isDev()) {
            return;
        }
        if (!created) {
            baseline.current = { config, center };
            return;
        }
        if (!warned.current.config) {
            const keys = changedKeys(baseline.current.config, config);
            if (keys.length > 0) {
                warned.current.config = true;
                console.warn(
                    `Canvas Tile Engine: the config prop changed after the engine was created (${keys.join(", ")}), ` +
                        `but config is read once on creation, so the change was ignored. ` +
                        `Use the runtime APIs on the engine handle for live updates (engine.setBounds, ` +
                        `engine.setScaleLimits, engine.setEventHandlers, engine.setScale, ...) ` +
                        `or remount the component with a new key to apply a whole new config.`,
                );
            }
        }
        if (
            !warned.current.center &&
            !sameValue(baseline.current.center, center)
        ) {
            warned.current.center = true;
            console.warn(
                `Canvas Tile Engine: the center prop changed after the engine was created, ` +
                    `but center is only the initial center, so the change was ignored. ` +
                    `Move the camera with engine.setCenter() or engine.goCenter(), ` +
                    `or remount the component with a new key.`,
            );
        }
    });
}
