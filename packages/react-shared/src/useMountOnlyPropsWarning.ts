import { useEffect, useRef } from "react";
import type { Coords } from "@canvas-tile-engine/core";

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
function changedKeys(before: object, after: object): string[] {
    const a = before as Record<string, unknown>;
    const b = after as Record<string, unknown>;
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((key) => !sameValue(a[key], b[key]));
}

type BuiltFrom = { config: object; center: Coords };
type Warned = { config: boolean; center: boolean };

/** Log, once per prop, what differs from the props the engine was built from. */
function reportChanges(built: BuiltFrom, config: object, center: Coords, warned: Warned): void {
    if (!warned.config) {
        const keys = changedKeys(built.config, config);
        if (keys.length > 0) {
            warned.config = true;
            console.warn(
                `Canvas Tile Engine: the config prop changed after the engine was created (${keys.join(", ")}), ` +
                    `but config is read once on creation, so the new value is not applied to the engine. ` +
                    `To change the engine, use the runtime APIs on the engine handle (engine.setBounds, ` +
                    `engine.setScaleLimits, engine.setEventHandlers, engine.setScale, ...) ` +
                    `or remount the component with a new key to apply a whole new config. ` +
                    `If the prop only mirrors engine state (such as the scale from onZoom), keep that state out of config.`,
            );
        }
    }
    if (!warned.center && !sameValue(built.center, center)) {
        warned.center = true;
        console.warn(
            `Canvas Tile Engine: the center prop changed after the engine was created, ` +
                `but center is only the initial center, so the new value is not applied to the engine. ` +
                `Move the camera with engine.setCenter() or engine.goCenter(), ` +
                `or remount the component with a new key. ` +
                `If the prop only mirrors the camera (such as coords from onCoordsChange), pass a fixed initial center instead.`,
        );
    }
}

/** Tells the warning which props an engine was built from, and when it is gone. */
export interface MountOnlyPropsTracker {
    /**
     * Call where the engine is constructed, with the values it was built from
     * (the same shape the hook is given on every render).
     */
    created(config: object, center: Coords): void;
    /** Call where the engine is destroyed. */
    destroyed(): void;
}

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
 * layout, and both platforms rebuild it when the `engine` handle changes.
 *
 * `renderer` is deliberately not checked: an inline `new RendererCanvas()` is
 * the documented usage and has a new identity on every render.
 *
 * @param config The config prop. A platform that overrides part of it on
 * creation passes it with those fields blanked, here and to `created`, so a
 * change to them is not reported.
 */
export function useMountOnlyPropsWarning(config: object, center: Coords): MountOnlyPropsTracker {
    const baseline = useRef<BuiltFrom | null>(null);
    const warned = useRef<Warned>({ config: false, center: false });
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
        if (!built) {
            return;
        }
        // The NODE_ENV test is written inline, not through isDev(), so a
        // production bundler folds it to `false` and drops reportChanges and
        // its strings. The try covers a missing `process` (no bundler), and
        // keeps a dev aid from ever breaking the app.
        try {
            if (process.env.NODE_ENV !== "production") {
                reportChanges(built, config, center, warned.current);
            }
        } catch {
            // No warning is better than a crash here.
        }
    });

    return tracker.current;
}
