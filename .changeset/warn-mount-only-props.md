---
"@canvas-tile-engine/react": patch
"@canvas-tile-engine/react-native": patch
---

Warn in development when the `config` or `center` prop changes after the engine was created. Both are read once on creation, so the change was already ignored; the warning names the changed config keys and points to the runtime APIs (`engine.setBounds`, `engine.setCenter`, ...) or a `key` remount. Props are compared by value, so an inline `config={{ ... }}` with unchanged content does not warn, and nothing is logged in production. On React Native, `size.width`/`size.height` and `responsive` are not reported, since layout owns them there.

React Native: `config` and `center` are now read when the engine is created on first layout, as documented. With a stable renderer they were taken from the first render, so a change made before the first layout was dropped.

The existing dev warnings (a draw call before the engine mounted, the same content registered twice without an id) now also appear in Vite browser builds, where they were silently off.
