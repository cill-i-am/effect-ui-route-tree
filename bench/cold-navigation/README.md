# Cold deep-link navigation baseline

This opt-in experiment compares the public Effect UI route-tree browser adapter against TanStack React Router on a **cold direct document navigation** to a static nested route. It does not measure a warm in-app transition, server rendering, code splitting, router-only CPU cost, or the performance of either library in general. It requires no application services, deployment or publication.

## Fixture and contract

Both implementations declare the same nested route hierarchy and use the same loopback endpoints:

```
root
└── /workspace           GET /api/workspace → Workspace
    └── /reports          GET /api/reports   → Reports
        ├── /summary      GET /api/summary   → Summary
        └── /audit        GET /api/audit     → Audit
```

Each endpoint independently returns plain text after a programmed 20 ms server delay. Neither leaf loader requires a parent response as input. The output is one visible heading, `Workspace / Reports / Summary` (or `Audit`). No preload, network emulation, provider setup beyond the required router, or artificial serialization is added to either implementation. The Effect UI adapter consumes its normal matched section stream and renders one DOM heading; TanStack uses its normal React RouterProvider and outlets. Both are bundled in production mode with the same esbuild version, flags and pinned dependencies. The Effect consumer links the just-built checkout through its export map and checks that the bundle resolves one copy of each Effect peer from the consumer.

Each trial opens a new browser context, page, and ephemeral loopback HTTP server, with `Cache-Control: no-store`; service workers are blocked. A single headless Chromium process is reused within a run. Thus cold means a fresh document and empty context HTTP cache, not an entirely fresh OS process or a cold disk cache. The server independently checks exactly one document and JS bundle request, exactly one completed GET for each of the three expected API routes, and no cancellation or sibling fetch. Chromium Resource Timing corroborates those requests and the raw delivered bundle size. Success additionally requires the exact URL, one visible expected heading, and no uncaught page errors.

The negative control injects one real duplicate `GET /api/workspace` into the HTML, leaving the intended route and heading intact. It must exit nonzero with `PHYSICAL_REQUEST_MISMATCH` and show the extra physical request. A timeout, browser launch failure, or unrelated assertion does not count. The recorded negative [exited 1 for that assertion](evidence/negative.txt).

## Measurement protocol

- Two warm-up pairs (recorded, excluded from estimates), then 12 paired trials on Summary, then six held-out pairs on Audit, with alternating order within each phase (equal first/second position). All counts and the holdout path are fixed in the script before measurement. No adaptive stopping or outlier removal.
- Primary: milliseconds from Chromium navigation time origin to the expected heading's DOM commit, observed inside the page using a MutationObserver. Secondary: the second subsequent animation frame (a rendering opportunity, not a literal pixel-paint measurement), and server-observed API elapsed span from first request start to last response finish. The latter uses a separate monotonic server clock; it is not subtracted from browser timestamps.
- Report medians for each implementation, median within-pair differences (Effect minus TanStack), and a deterministic 10,000-resample paired percentile bootstrap interval. These are descriptive estimates with limited precision on one machine; pairs may still be correlated and the machine load is uncontrolled.
- Report raw minified JS body bytes actually served; separately compute gzip and Brotli with Node zlib defaults for comparison. Compression is **not** used by the local timing server, so compressed sizes are not wire-byte timing measurements. Includes the selected framework, router, dependencies and fixture; not a router-only bundle size.

## Replay

Use a fresh disposable clone of this repository, with the benchmark commit applied, and an installed Chromium executable. From the repository root, run these checks and commands with Node 26.13.1 and npm 11.20.0. They deliberately isolate npm's home and cache; **do not install if either prefix disagrees or the physical checkout is not the disposable one you intended**. For a different operating system, set `CHROMIUM_EXECUTABLE` to your installed compatible binary.

```sh
set -eu
repo_dir="$(pwd -P)"
# Stop here unless that exact path is your disposable clone, not your working repo.
test "$(git rev-parse --show-toplevel)" = "$repo_dir"
runtime_dir="$(mktemp -d)"
mkdir -p "$runtime_dir/home" "$runtime_dir/cache"
export HOME="$runtime_dir/home" npm_config_cache="$runtime_dir/cache"
test -f package.json && test ! -L package.json || exit 1
test "$(pwd -P)" = "$repo_dir" || exit 1
test "$(npm prefix)" = "$repo_dir" || exit 1
test "$(npm --prefix "$repo_dir" prefix)" = "$repo_dir" || exit 1
npm --prefix "$repo_dir" ci --ignore-scripts --no-audit --no-fund
npm --prefix "$repo_dir" run build

project_dir="$repo_dir/bench/cold-navigation"
cd "$project_dir"
test -f package.json && test ! -L package.json || exit 1
test "$(pwd -P)" = "$project_dir" || exit 1
test "$(git rev-parse --show-toplevel)" = "$repo_dir" || exit 1
test "$(npm prefix)" = "$project_dir" || exit 1
test "$(npm --prefix "$project_dir" prefix)" = "$project_dir" || exit 1
npm --prefix "$project_dir" ci --ignore-scripts --no-audit --no-fund
./node_modules/.bin/tsc -p tsconfig.json
./node_modules/.bin/tsc -p tsconfig.json --exactOptionalPropertyTypes false

node run.mjs baseline > "$runtime_dir/baseline.json"
if node run.mjs negative > "$runtime_dir/negative.log" 2>&1; then exit 1; fi
grep 'PHYSICAL_REQUEST_MISMATCH' "$runtime_dir/negative.log"
```

The baseline JSON contains the environment, individual paired samples, excluded warm-ups, physical request and Resource Timing evidence, separate bundle sizes, and computed summaries. Do not compare timing runs on different machines as though paired. Review actual request start/finish times to distinguish the loader schedule from framework and bundle startup costs.

## Recorded baseline

Source checkout `f87bf805cb79a1f9b110b5d35f191c646d43e09d` (`effect-ui-route-tree` 0.30.0); Effect 4.1.6, Effect UI `7bff56b`, TanStack React Router 1.170.45, React 19.3.1, esbuild 0.28.2, Playwright Core 1.65.1. Chrome 158.0.8127.108, Node 26.13.1, npm 11.20.0, macOS Darwin 27.2.0 arm64, Apple M1 Pro (10 logical CPUs, 32 GiB RAM), headless 1280 × 720, unthrottled loopback. Full evidence: [baseline.json](evidence/baseline.json). All 40 positive navigations passed, including warm-ups. An earlier identical run overlapped the negative-control launch and was discarded wholesale; this recorded run used the same unchanged protocol with no concurrent benchmark or negative-control launch by this task.

| Phase / metric (ms) | Effect median | TanStack median | Median paired E−T | Paired bootstrap 95% interval |
|---|---:|---:|---:|---:|
| Summary: DOM commit (primary) | 113.8 | 65.7 | +47.7 | [38.2, 56.1] |
| Summary: second frame | 125.8 | 82.8 | +44.7 | [33.4, 51.0] |
| Summary: API span | 69.2 | 21.9 | +47.5 | [45.9, 48.0] |
| Audit: DOM commit (holdout) | 111.8 | 62.5 | +50.3 | [47.5, 54.1] |
| Audit: second frame | 125.4 | 81.5 | +43.1 | [38.1, 51.6] |
| Audit: API span | 69.0 | 22.3 | +46.9 | [45.1, 48.8] |

| Production JS body | Raw bytes | Gzip bytes | Brotli bytes |
|---|---:|---:|---:|
| Effect | 341,211 | 116,245 | 102,093 |
| TanStack | 302,047 | 96,832 | 84,386 |

The server ledger shows all three Effect requests ran serially in every sample, while all three TanStack requests overlapped in every sample. The roughly 47 ms API-span difference is consistent with the end-to-heading gap; this is evidence about the default route loader schedule for independent reads, **not** an estimate of router CPU overhead or proof of a universal speed disadvantage. For parent-dependent loaders that must consume the parent result, different scheduling would be necessary and this baseline would not apply. Likewise, the bundle size difference includes the framework/runtime choices of this particular minimal fixture. No claims are made about production network conditions or user-facing performance in a real app.
