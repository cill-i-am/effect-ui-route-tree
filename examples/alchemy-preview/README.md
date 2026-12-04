# Opt-in Alchemy Effect UI SSR preview

This example uses the existing Project Desk public record and a subset of its routes to demonstrate **buffered server rendering with request-scoped Route Tree loaders**. It is separate from the default browser example and the published package. No application or infrastructure changes occur outside local workerd.

## Run

Use Node 26 and npm 11. From the repository root:

```sh
npm ci --ignore-scripts
npm run build
cd examples/alchemy-preview
npm ci --ignore-scripts
npm run install:source
npm run verify
```

`install:source` packs the built checkout under a content-specific filename and installs that exact local tarball without changing the opt-in lock. This avoids silently reusing an older tarball. The verifier checks the installed versions and invokes beta.88's published `buildInChild` entry directly with the Cloudflare target. It asserts the generated SSR Worker exists and the unrendered client index does not, then serves that module on loopback `127.0.0.1:48982` with workerd. It stops its own process after checking the responses. Use `PREVIEW_PORT` for another free local port.

Expected: `ALCHEMY_PREVIEW_VERIFIED`. The checks cover deep-link HTML (`/projects/41/activity/entries/2?scope=team`), an actual 302 (`/latest`), denied and missing routes (403 and 404), and request scope balance (one acquisition/release for the admitted project, zero for denial/missing project, one release on missing child).

## What this proves

- Alchemy's [beta.88 Effect UI hosting adapter](https://alchemy.run/blog/2026-12-01-beta-88/#effect-ui-websites) builds the Worker and assets. The integrated Effect 4.2 `HtmlServerVite` plugin uses `virtual:effect/ui/server`, which the adapter recognizes; the older pinned `@effect/ui` plugin uses a different virtual module name. Route Tree still uses the pinned SDK for typed route cases. The root package and default dependencies are unchanged.
- The request handler resolves the location with Route Tree, maps its typed outcome to HTTP status or redirect, and renders inside `withRouteResult`. Only buffered HTML leaves that bracket; nothing serializes server-owned frames or resources.
- The fixture is server-only by design. There is no DOM hydration, client-session restoration, or browser performance claim. The default Project Desk browser example retains its own SDK and behavior. Static SPA hosting is a separate choice: in the pilot, an asset-only fallback served a missing JSON record as HTML/200. Keep data endpoints separate or use appropriate Worker-first routing.

## Limitations

The original 4 December 2026 pilot at Route Tree `657b875517e7af768576cb135f40dc3ba04b6284` and Alchemy `v2.0.0-beta.88` (`2de9f7785a9089e270d93730e3172e7e50094e6c`) passed the library's in-process cancellation tests, but closing a local HTTP socket after one chunk did **not** prevent the second chunk. The same occurred on a directly served Worker and an independent native `ReadableStream` control that emitted neither an abort nor a cancel event. The route scope closed at normal completion. Do not infer early transport abort propagation or production behavior from this test. Streaming requires a body-owned scope and a separate real transport cancellation witness; this example deliberately uses buffered rendering.

npm can emit peer warnings from beta.88's transitive `@distilled.cloud/*@1.0.0-rc.23` packages expecting Effect `~4.1.7`, while the provider catalog uses 4.2.0. The optional example explicitly pins both `alchemy` and `@alchemy.run/frontend-frameworks` at beta.88 because the source-provider module imports the core package. It does not upgrade the root library's Effect dependency or establish support for all provider operations.

The verifier does not use `alchemy dev`, bootstrap a stack, authenticate with Cloudflare, publish a package, or deploy anything.
