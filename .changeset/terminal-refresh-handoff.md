---
"effect-ui-route-tree": patch
---

Release a completed refresh reservation before waking passive visit waiters, so a caller that observes Ready or Failed can immediately submit the next refresh or use the owning retry ticket. Preserve the completed receipt's own result and reject competing commands while a refresh is still pending.
