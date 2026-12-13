---
"@canvas-tile-engine/react": patch
"@canvas-tile-engine/react-native": patch
---

Warn in development when the `config` or `center` prop changes after the engine was created. Both are read once on creation, so the change was already ignored; the warning names the changed config keys and points to the runtime APIs (`engine.setBounds`, `engine.setCenter`, ...) or a `key` remount. Props are compared by value, so an inline `config={{ ... }}` with unchanged content does not warn, and nothing is logged in production.
