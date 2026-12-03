---
"effect-ui-route-tree": patch
---

Disconnect a section's refresh port before waking abandoned visit waiters when its last observer retires. A reentrant refresh now returns `Rejected` instead of being accepted by a closed observer, while other live subscribers and later remounts retain their normal refresh behavior.
