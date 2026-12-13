import { useEffect, useRef } from "react";
import type { CanvasTileEngineConfig, Coords } from "@canvas-tile-engine/core";

// A bare `process.env.NODE_ENV` read, not a `typeof process` guard: Vite and
// esbuild replace only that exact expression, so in the browser `process`
// itself does not exist and a guard on it would turn the warning off for good.
const isDev = () => {
    try {
        return process.env.NODE_ENV !== "production";
    } catch {
        return false;
    }
};

/**
 * Structural equality for plain config data (objects, arrays, primitives).
 * A missing key equals an `undefined` one, and `0` equals `-0`: neither
 * difference changes what the engine would be built from.
 */
function sameValue(a: unknown, b: unknown): boolean {
    if (a === b || (a !== a && b !== b)) {
        return true;
    }
    if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) {
        return false;
    }
    if (Array.isArray(a) !== Array.isArray(b)) {
        return false;
    }
    const ra = a as Record<string, unknown>;
    const rb = b as Record<string, unknown>;
    return [...new Set([...Object.keys(ra), ...Object.keys(rb)])].every((key) => sameValue(ra[key], rb[key]));
}

/** Top-level config keys whose value differs between two configs. */
function changedKeys(before: CanvasTileEngineConfig, after: CanvasTileEngineConfig): string[] {
    const a = before as unknown as Record<string, unknown>;
    const b = after as unknown as Record<string, unknown>;
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((key) => !sameValue(a[key], b[key]));
}

/** Tells the warning which props an engine was built from, and when it is gone. */
export interface MountOnlyPropsTracker {
    /** Call where the engine is constructed, with the exact values passed to it. */
    created(config: CanvasTileEngineConfig, center: Coords): void;
    /** Call where the engine is destroyed. */
    destroyed(): void;
}

const NO_KEYS: readonly string[] = [];

/**
 * Dev only: warn when `config` or `center` changes after the engine was
 * created. Both are read once on creation, so a later change is silently
 * ignored, which looks like a broken prop to anyone expecting React's usual
 * reactivity. Values are compared structurally, so a new inline object with
 * the same content (`config={{ ... }}` on every render) stays quiet. Each prop
 * is reported once per engine; a `key` remount or a new engine starts over.
 *
 * The baseline is what the mount component reports through the returned
 * tracker, not what some render saw: React Native creates the engine on first
 * layout from a memoized handler, and both platforms rebuild it when the
 * `engine` handle changes.
 *
 * `renderer` is deliberately not checked: an inline `new RendererCanvas()` is
 * the documented usage and has a new identity on every render.
 *
 * @param ignoredConfigKeys Top-level config keys the platform overrides
 * anyway, so a change to them is not worth reporting.
 */
export function useMountOnlyPropsWarning(
    config: CanvasTileEngineConfig,
    center: Coords,
    ignoredConfigKeys: readonly string[] = NO_KEYS,
): MountOnlyPropsTracker {
    const baseline = useRef<{ config: CanvasTileEngineConfig; center: Coords } | null>(null);
    const warned = useRef({ config: false, center: false });
    const tracker = useRef<MountOnlyPropsTracker>({
        created: (createdConfig, createdCenter) => {
            baseline.current = { config: createdConfig, center: createdCenter };
            warned.current = { config: false, center: false };
        },
        destroyed: () => {
            baseline.current = null;
        },
    });

    useEffect(() => {
        const built = baseline.current;
        if (!built || !isDev()) {
            return;
        }
        if (!warned.current.config) {
            const keys = changedKeys(built.config, config).filter((key) => !ignoredConfigKeys.includes(key));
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
        if (!warned.current.center && !sameValue(built.center, center)) {
            warned.current.center = true;
            console.warn(
                `Canvas Tile Engine: the center prop changed after the engine was created, ` +
                    `but center is only the initial center, so the change was ignored. ` +
                    `Move the camera with engine.setCenter() or engine.goCenter(), ` +
                    `or remount the component with a new key.`,
            );
        }
    });

    return tracker.current;
}
