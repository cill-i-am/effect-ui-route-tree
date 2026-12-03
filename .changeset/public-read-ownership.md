---
"effect-ui-route-tree": patch
---

Share a pending public read across cache-entry eviction, so a returning foreground reader joins the existing lookup. Detach failed lookups before waking their callers, without allowing an abandoned lookup to invalidate a newer successful result or evict another key.
