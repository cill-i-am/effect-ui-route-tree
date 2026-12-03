---
"effect-ui-route-tree": patch
---

Do not delay a new public read behind disposal of an evicted or expired settled preview. Retire the old retained lease in its existing read owner so owner shutdown still joins the cleanup. Preserve in-flight sharing, explicit freshness, and cancellation of obsolete speculative callers.
