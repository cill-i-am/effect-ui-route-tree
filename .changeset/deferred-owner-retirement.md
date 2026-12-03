---
"effect-ui-route-tree": patch
---

End deferred render streams silently when their owning scope retires, and prevent settled data from replaying to a new observer after retirement. Explicit `current` and `await` reads still expose the underlying Effect outcome, including interruption; live success and typed failure remain observable.
