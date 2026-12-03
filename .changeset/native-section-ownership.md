---
"effect-ui-route-tree": patch
---

Native route subsets now observe the route selected by the host. A literal sibling outside the subset stays `Outside` even when an included parameter route could also match its URL. Independently constructed codecs continue decoding the native URL using their own route definitions.
