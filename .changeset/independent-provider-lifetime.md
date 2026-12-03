---
"effect-ui-route-tree": patch
---

Keep an admitted parent provider alive until interrupted independent loaders, including parallel critical groups, finish cleanup. Independent reads still start concurrently and retain their normal failure and admission behavior.
