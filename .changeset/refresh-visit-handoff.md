---
"effect-ui-route-tree": patch
---

Allow an acknowledged refresh submitted after native navigation commits but before the new branch is selected to join that visit if the target definition is retained. Reject outgoing-only targets, abandon superseded receipts, and let the next native visit reserve its own bounded refresh slot without waiting for an obsolete caller.
