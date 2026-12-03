---
"effect-ui-route-tree": patch
---

Avoid decoding an independent section again on native fragment-only updates after it has already resolved Outside for the same visit and path/search. Continue publishing distinct Outside locations and decoding each new native visit; matched route admission and explicit refresh behavior are unchanged.
