---
"effect-ui-route-tree": minor
---

Add `readCached(key)` to `makePublicRead` to inspect an already-settled, retained successful public value without starting or joining a lookup. Preserve decoded-key identity, native cache freshness and recency, and the owning scope's interruption boundary.
