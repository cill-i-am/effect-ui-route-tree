---
"effect-ui-route-tree": patch
---

Read `location` and `invalidateFrom` from getter-backed requests in `resolveRequests` and ignore unrelated metadata such as `outside` so it cannot bypass route selection.
