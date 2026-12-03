---
"effect-ui-route-tree": patch
---

Improve `atRoute` diagnostics when a decoded location is paired with an incompatible sibling segment. TypeScript identifies the conflicting route tags instead of a recursive parent mismatch. Preserve the service requirements of every compatible alternative segment, including when a typed selection result is expected.
