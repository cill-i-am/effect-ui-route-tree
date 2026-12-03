---
"effect-ui-route-tree": patch
---

Start a fresh redirect budget when a native push or unrelated replacement supersedes a pending redirect. Consecutive replacements in the same redirect chain still stop after eight hops.
