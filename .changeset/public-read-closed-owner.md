---
"effect-ui-route-tree": patch
---

Reject public-read and warm requests as soon as their owning scope closes, even if other finalizers have not finished. A lookup that completes during shutdown cannot replay a retained or already-disposed success; live reads and normal typed failures retain their existing behavior.
