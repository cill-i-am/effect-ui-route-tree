# effect-ui-route-tree

## 0.29.0

### Minor Changes

- Keep a parent scope alive until an interrupted dependent loader finishes cleanup, and register replacement visits before waking callers waiting for navigation to settle.
  
  Infer payload unions when selecting among typed frame producers. A redirect through a union of codecs now requires a target every possible codec supports. Narrow the codec first when choosing a codec-specific target. A loader that can attach to different parents now requires a host service unless every possible parent chain provides it.
  
  The Project Desk starter demonstrates scoped recovery for retired sections and activity entries.
