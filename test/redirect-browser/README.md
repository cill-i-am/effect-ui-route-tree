# Same-entry redirect cancellation

This separate, local-only browser fixture compares the public Effect UI adapter and TanStack Router 1.170.45 in Chromium. It does not publish, deploy, or contact any application service. The loopback server holds real HTTP responses until each journey releases them; each journey gets a new browser context, server, and request ledger.

The paired guard journeys use the same URLs, delays, responses, and native history actions. A same-entry recheck during the first pending guard must close its request; releasing that old redirect must not fetch Status or write history. The second guard either admits Review or legitimately redirects to Status, replacing the same native entry. A recheck receipt is library-specific (`Ready`/`Abandoned` for this adapter; `Settled` for TanStack's promise), so it is not treated as a cross-library equivalence claim.

The Effect-only journeys additionally suspend an interruptible host `Router.navigate` **after** the guard returns a redirect. TanStack's normal redirect processing is not a custom host-dispatch fixture, so the guard comparison does not imply parity at this separate boundary. A leaf recheck must retire the old dispatch before it can modify history. A fresh dispatch must still be able to commit; an uncontested dispatch must not be suppressed. The held-out parent recheck presses native Back while the fresh replacement is held, then native Forward and Back: both dispatch requests close once, the exact Review entry is restored, and only the fresh admission reads Review. Every journey checks terminal heading focus, the same draft input and value, a single document, browser history entry keys, and exact server request and cancellation lists.

The source model in `../redirect-refresh-model-case.mts` expands the following bounded event graph into six deterministic traces (leaf and ancestor refresh × three outcomes):

```
Home -> Review guard -> Held obsolete dispatch
                          | reject unrelated refresh -> same dispatch
                          | accept leaf/ancestor refresh -> new guard
                              | Ready -> Review (same entry)
                              | Redirect -> held current dispatch
                                  | release -> Status (replace)
                                  | Back -> Home -> Forward -> fresh Review
```

Each trace checks actual route selection, sequence, dispatch writes, finalizers, and refresh receipts using Deferred/Queue gates, not delays or sleeps. It runs in the main `npm test` suite. Browser tests are opt-in so normal consumers and the build do not need React or Chrome.

## Replay

Run from the root of an isolated checkout with Node 26.13.1 and npm 11.20.0. Use a fresh local runtime directory for npm and Chrome, rather than a user cache or profile:

```sh
set -eu
repo_dir="$(pwd -P)"
test "$(git rev-parse --show-toplevel)" = "$repo_dir"
test -f package.json && test ! -L package.json || exit 1
runtime_dir="$(mktemp -d)"
mkdir -p "$runtime_dir/home" "$runtime_dir/cache"
export HOME="$runtime_dir/home" npm_config_cache="$runtime_dir/cache"
test "$(npm prefix)" = "$repo_dir" || exit 1
npm --prefix "$(pwd -P)" ci --ignore-scripts --no-audit --no-fund
npm --prefix "$repo_dir" test
cd test/redirect-browser
test "$(pwd -P)" = "$repo_dir/test/redirect-browser"
test -f package.json && test ! -L package.json || exit 1
test "$(npm prefix)" = "$repo_dir/test/redirect-browser" || exit 1
npm --prefix "$(pwd -P)" ci --ignore-scripts --no-audit --no-fund
./node_modules/.bin/tsc -p tsconfig.json
./node_modules/.bin/tsc -p tsconfig.json --exactOptionalPropertyTypes false
node run.mjs all
```

`CHROMIUM_EXECUTABLE` may point to a compatible installed Chromium binary. The default is the macOS Chrome application. The fixture links the just-built package through its export map and resolves each peer from the fixture's single pinned installation, asserting the resulting bundle inputs. This is separate from testing the exact release tarball in a clean installed consumer.

The negative control changes exactly the built dispatch retirement signal **in the disposable browser bundle**, preserving native-location cancellation and leaving the actual checkout untouched:

```sh
negative_exit=0
node run.mjs fault > "$runtime_dir/negative.log" 2>&1 || negative_exit=$?
test "$negative_exit" -eq 1 || exit 1
grep 'OLD_DISPATCH_WROTE_HISTORY' "$runtime_dir/negative.log"
```

Expected: exit 1 with the obsolete dispatch replacing the Review entry and making an extra Status request while the newer guard is still held. An unrelated timeout or build error is not a passing negative control. The ordinary positive run emits one JSON evidence row per journey, including physical request order, closed requests, document count, history entry keys, terminal headings, finalizers, and receipts.
