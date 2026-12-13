/**
 * Whether dev-only warnings should run. A bare `process.env.NODE_ENV` read,
 * not a `typeof process` guard: Vite and esbuild replace only that exact
 * expression, so in the browser `process` itself does not exist and a guard on
 * it would turn every warning off for good. Without a bundler the read throws,
 * which counts as production.
 */
export const isDev = (): boolean => {
    try {
        return process.env.NODE_ENV !== "production";
    } catch {
        return false;
    }
};
