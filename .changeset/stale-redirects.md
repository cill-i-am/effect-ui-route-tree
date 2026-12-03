---
"effect-ui-route-tree": patch
---

Cancel suspended route redirects when native history advances or an accepted revalidation supersedes the current attempt. Hosts that delay a history replacement must keep that wait interruptible.
