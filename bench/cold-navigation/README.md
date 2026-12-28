# Cold deep-link navigation baseline

This opt-in experiment compares the public Effect UI route-tree browser adapter (ordered and explicitly independent critical loads) against TanStack React Router on a **cold direct document navigation** to a static nested route. It does not measure a warm in-app transition, server rendering, code splitting, router-only CPU cost, or the performance of either library in general. It requires no application services, deployment or publication.

## Fixture and contract

All three arms declare the same nested route hierarchy and use the same loopback endpoints:

```
root
└── /workspace           GET /api/workspace → Workspace
    └── /reports          GET /api/reports   → Reports
        ├── /summary      GET /api/summary   → Summary
        └── /audit        GET /api/audit     → Audit
```

Each endpoint independently returns plain text after a programmed 20 ms server delay. No read uses any parent response as input. The output is one visible heading, `Workspace / Reports / Summary` (or `Audit`). There are no admission checks in this timing journey, nor any preload, network emulation, provider setup beyond the required router, or artificial serialization. The Effect UI adapter consumes its normal matched section stream and renders one DOM heading; TanStack uses its normal React RouterProvider and outlets. All are bundled in production mode with the same esbuild version, flags and pinned dependencies. Each Effect consumer links the just-built checkout through its export map and checks that the bundle resolves one copy of each Effect peer from the consumer.

- `effect`: the original `define().child` ordered loader declarations, unchanged.
- `effect-independent`: the same Effect fixture, changing only the four API-reading segment declarations to the public `define().independent(parent, id, { deps, load })` API. Each static `deps` is a primitive identity; each loader accepts no parent data and performs its own fetch using its Effect-provided abort signal. The root remains ordered. The selected branch contains three adjacent independent reads.
- `tanstack`: the original TanStack React Router loader declarations, unchanged.

This is an opt-in comparison for genuinely independent reads, not a change to any ordered application's semantics. A guarded or parent-dependent read must still respect its admission/dependency barrier. The separate lifecycle checks below exercise those barriers without adding them to the timing journey.

Each trial opens a new browser context, page, and ephemeral loopback HTTP server, with `Cache-Control: no-store`; service workers are blocked. A single headless Chromium process is reused within a run. Thus cold means a fresh document and empty context HTTP cache, not an entirely fresh OS process or a cold disk cache. The server independently checks exactly one document and JS bundle request, exactly one completed GET for each of the three expected API routes, and no cancellation, sibling fetch or unexpected URL (apart from the browser's optional favicon request). Chromium Resource Timing corroborates those requests and the raw delivered bundle size. Success additionally requires the exact URL, one visible expected heading, and no uncaught page errors. The server requires the ordered Effect requests to occur in route order without overlap, and the independent Effect and TanStack requests to share a positive interval during which all three requests are in flight. These are physical request assertions, not a wall-clock threshold used to select samples.

The negative control injects one real duplicate `GET /api/workspace` into the HTML, leaving the intended route and heading intact. It must exit nonzero with `PHYSICAL_REQUEST_MISMATCH` and show the extra physical request. A timeout, browser launch failure, or unrelated assertion does not count. The historical two-arm negative [exited 1 for that assertion](evidence/negative.txt); the current protocol can run the same control against any of the three arms (`node run.mjs negative <arm>`, default `effect-independent`). [All three recorded negatives](evidence/matched-negative.txt) exited 1 with their respective duplicate physical request assertion.

## Measurement protocol

- Six warm-up blocks (recorded, excluded from estimates), then 12 matched three-arm blocks on Summary, then six held-out blocks on Audit. Every complete six-block cycle uses all six permutations of the arms, balancing each position and both directions of arm-to-arm transitions. All counts and the holdout path are fixed in the script before measurement. No adaptive stopping or outlier removal.
- Primary: milliseconds from Chromium navigation time origin to the expected heading's DOM commit, observed inside the page using a MutationObserver. Secondary: the second subsequent animation frame (a rendering opportunity, not a literal pixel-paint measurement), server-observed API elapsed span from first request start to last response finish, and common overlap (earliest finish minus latest start, floored at zero). The latter two use a separate monotonic server clock; they are not subtracted from browser timestamps.
- Report medians for each arm, median within-block differences for all three contrasts (independent minus ordered, independent minus TanStack, ordered minus TanStack), and deterministic 10,000-resample paired percentile bootstrap intervals. These are descriptive estimates with limited precision on one machine; blocks may still be correlated and the machine load is uncontrolled. An interval crossing zero is not proof of equivalence or non-inferiority.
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
npm --prefix "$repo_dir" test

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
node guard-admission.ts

node run.mjs baseline > "$runtime_dir/matched-independent.json"
for arm in effect effect-independent tanstack; do
  negative_exit=0
  node run.mjs negative "$arm" > "$runtime_dir/negative-$arm.log" 2>&1 || negative_exit=$?
  test "$negative_exit" -eq 1
  grep -F "PHYSICAL_REQUEST_MISMATCH $arm summary duplicate GET /api/workspace" "$runtime_dir/negative-$arm.log"
done
```

The matched JSON contains the environment, individual matched samples, excluded warm-ups, physical request and Resource Timing evidence, separate bundle sizes, and computed summaries. Do not compare timing runs on different machines as though paired. Review actual request start/finish times to distinguish the loader schedule from framework and bundle startup costs.

## Lifecycle verification

The strict-typed `guard-admission.ts` probe uses the public `independent` constructor and deterministic Deferred/TestClock gates to exercise a guard between independent reads. It checks that neither the guarded read nor its descendant starts before admission; denial produces the typed `Forbidden` issue and keeps only the admitted prefix; on approval the two critical reads start together, and an ordered child waits for and receives admitted parent data. The probe is not part of any measured JS bundle.

The full repository suite also covers the following contracts on the unmodified runtime ([recorded verification](evidence/lifecycle.txt)):

- `test/critical.test.mjs`: gated independent reads overlap while an ordered child waits and receives its actual parent value.
- `test/independent-provider-lifetime.test.mjs`: departure cancels pending independent clients; their finalizers complete while their provider remains alive, including a two-reader critical group; a failed child cannot dispose a retained provider.
- `test/guard-provider-lifetime.test.mjs`: abandoned admission drains service-borrowing cleanup, and a denied visit retains its typed issue and admitted prefix before a recovery visit.
- `test/request-cancel-probe.test.mjs`: explicit request-scope closure cancels a held nested acquisition, drains scopes before retry, and does not cancel a different request.

## Historical two-arm baseline (protocol 1)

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

## Recorded matched independent experiment (protocol 2)

Source checkout `33543749543ea515bf341716551e1d0bd8ae0c91`, same package/peer versions and host configuration as the historical baseline above; no runtime changes. Chrome 158.0.8127.108; Node 26.13.1; npm 11.20.0; Apple M1 Pro arm64, 32 GiB RAM. Run started `2026-12-05T22:01:28.023Z`; 29.94 seconds from runner start through the final trial (excludes later negative controls and browser shutdown). Full evidence: [matched-independent.json](evidence/matched-independent.json). All 72 navigations passed (18 excluded warm-ups, 36 Summary, 18 Audit); all 24 ordered samples had serial physical requests, all 24 independent samples and all 24 TanStack samples had positive common overlap. Position counts were balanced in every phase. This was the first complete run of the matched protocol, with no discarded measurements or concurrent verification launched by this task.

| Phase / metric (ms) | Ordered Effect median | Independent Effect median | TanStack median | Paired independent−ordered [95% interval] | Paired independent−TanStack [95% interval] |
|---|---:|---:|---:|---:|---:|
| Summary: DOM commit (primary) | 113.50 | 67.55 | 64.15 | −49.35 [−53.25, −44.20] | −0.05 [−2.25, 6.70] |
| Summary: second frame | 128.50 | 82.80 | 81.95 | −43.25 [−50.50, −33.40] | −0.50 [−3.70, 6.50] |
| Summary: API span | 68.66 | 22.09 | 22.37 | −46.64 [−46.98, −45.84] | −0.45 [−0.69, −0.28] |
| Summary: common overlap | 0.00 | 21.66 | 21.84 | +21.66 [21.06, 21.86] | −0.50 [−0.62, −0.19] |
| Audit: DOM commit (holdout) | 112.75 | 66.90 | 60.95 | −45.75 [−51.35, −42.55] | +3.95 [3.10, 11.40] |
| Audit: second frame | 124.50 | 84.00 | 77.00 | −43.80 [−51.40, −27.15] | +8.35 [0.95, 11.25] |
| Audit: API span | 69.92 | 21.83 | 22.09 | −47.69 [−48.29, −47.55] | −0.27 [−1.27, 0.39] |
| Audit: common overlap | 0.00 | 21.32 | 21.75 | +21.32 [20.01, 21.82] | −0.60 [−1.53, 0.21] |

Differences are medians of differences **within the same matched block**, not differences of arm medians. The raw JSON also reports ordered−TanStack and the observed minimum and maximum paired differences for all metrics.

| Production JS body | Raw bytes | Gzip bytes | Brotli bytes |
|---|---:|---:|---:|
| Ordered Effect | 341,211 | 116,245 | 102,093 |
| Independent Effect | 341,283 | 116,251 | 102,202 |
| TanStack | 302,047 | 96,832 | 84,386 |

The original control bundles match the historical sizes exactly. The opt-in changes the raw bundle by +72 bytes relative to ordered Effect (+6 gzip, +109 Brotli). On these independent reads, the opt-in removed approximately 47 ms of API span and 46–49 ms of within-block DOM-commit delay versus the ordered Effect arm. Both concurrent arms demonstrate almost the same physical API span. Summary's independent−TanStack commit interval includes zero; Audit has a small observed positive difference in the same comparison. This does **not** establish overall parity, a universal ranking, a pure router overhead estimate, or that dependent/guarded routes can be parallelized. The wider holdout differences and small sample size matter. Keep ordered, guarded and scoped behavior as distinct correctness requirements from this narrow timing result.
