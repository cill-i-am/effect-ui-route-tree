# effect-ui-route-tree

## 0.30.1

### Patch Changes

- 498d4d5: Clean up pane listeners and resize observers when binding fails so later scrolls cannot overwrite the saved position.
- efb598d: Start a fresh redirect budget when a route reaches Ready. A later refresh can redirect even after eight previous hops. Consecutive redirects still stop at eight.
- 0601d1e: Read `location` and `invalidateFrom` from getter-backed requests in `resolveRequests` and ignore unrelated metadata such as `outside` so it cannot bypass route selection.

## 0.30.0

### Minor Changes

- ee6ff1f: Add `readCached(key)` to `makePublicRead` to inspect an already-settled, retained successful public value without starting or joining a lookup. Preserve decoded-key identity, native cache freshness and recency, and the owning scope's interruption boundary.

### Patch Changes

- 9ad162c: End deferred render streams silently when their owning scope retires, and prevent settled data from replaying to a new observer after retirement. Explicit `current` and `await` reads still expose the underlying Effect outcome, including interruption; live success and typed failure remain observable.
- 549363f: Keep an admitted parent alive while abandoned child admission checks finish cleaning up borrowed resources. An active denial still reports its typed issue and admitted prefix; a superseded guard cannot start its child loader or publish a stale result.
- 3d5e1c6: Keep an admitted parent provider alive until interrupted independent loaders, including parallel critical groups, finish cleanup. Independent reads still start concurrently and retain their normal failure and admission behavior.
- 7eeb981: Native route subsets now observe the route selected by the host. A literal sibling outside the subset stays `Outside` even when an included parameter route could also match its URL. Independently constructed codecs continue decoding the native URL using their own route definitions.
- 00c4788: Avoid decoding an independent section again on native fragment-only updates after it has already resolved Outside for the same visit and path/search. Continue publishing distinct Outside locations and decoding each new native visit; matched route admission and explicit refresh behavior are unchanged.
- 6200b7d: Suppress identical native location echoes while observing an outside route, avoiding unnecessary decoding and section notifications. Preserve distinct same-sequence fragment locations and normal admission when the section is entered again.
- a276824: Reject public-read and warm requests as soon as their owning scope closes, even if other finalizers have not finished. A lookup that completes during shutdown cannot replay a retained or already-disposed success; live reads and normal typed failures retain their existing behavior.
- fe1ec8b: Share a pending public read across cache-entry eviction, so a returning foreground reader joins the existing lookup. Detach failed lookups before waking their callers, without allowing an abandoned lookup to invalidate a newer successful result or evict another key.
- a276824: Do not delay a new public read behind disposal of an evicted or expired settled preview. Retire the old retained lease in its existing read owner so owner shutdown still joins the cleanup. Preserve in-flight sharing, explicit freshness, and cancellation of obsolete speculative callers.
- afb7d79: Start a fresh redirect budget when a native push or unrelated replacement supersedes a pending redirect. Consecutive replacements in the same redirect chain still stop after eight hops.
- aafd071: Allow an acknowledged refresh submitted after native navigation commits but before the new branch is selected to join that visit if the target definition is retained. Reject outgoing-only targets, abandon superseded receipts, and let the next native visit reserve its own bounded refresh slot without waiting for an obsolete caller.
- 96af400: Disconnect a section's refresh port before waking abandoned visit waiters when its last observer retires. A reentrant refresh now returns `Rejected` instead of being accepted by a closed observer, while other live subscribers and later remounts retain their normal refresh behavior.
- cfa85e2: Improve `atRoute` diagnostics when a decoded location is paired with an incompatible sibling segment. TypeScript identifies the conflicting route tags instead of a recursive parent mismatch. Preserve the service requirements of every compatible alternative segment, including when a typed selection result is expected.
- 629251f: Cancel suspended route redirects when native history advances or an accepted revalidation supersedes the current attempt. Hosts that delay a history replacement must keep that wait interruptible.
- 0618e19: Release a completed refresh reservation before waking passive visit waiters, so a caller that observes Ready or Failed can immediately submit the next refresh or use the owning retry ticket. Preserve the completed receipt's own result and reject competing commands while a refresh is still pending.

## 0.29.0

### Minor Changes

- Keep a parent scope alive until an interrupted dependent loader finishes cleanup, and register replacement visits before waking callers waiting for navigation to settle.
  
  Infer payload unions when selecting among typed frame producers. A redirect through a union of codecs now requires a target every possible codec supports. Narrow the codec first when choosing a codec-specific target. A loader that can attach to different parents now requires a host service unless every possible parent chain provides it.
  
  The Project Desk starter demonstrates scoped recovery for retired sections and activity entries.
