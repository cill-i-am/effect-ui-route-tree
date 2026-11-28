import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"

const { GITHUB_EVENT_NAME, GITHUB_REF, GITHUB_SHA, RELEASE_VERSION } = process.env
assert.equal(GITHUB_EVENT_NAME, "workflow_dispatch", "manual dispatch required")
assert.equal(GITHUB_REF, "refs/heads/main", "select main")
const manifest = JSON.parse(readFileSync("package.json"))
assert.equal(manifest.name, "effect-ui-route-tree")
assert.equal(manifest.version, RELEASE_VERSION, "requested version must equal package.json")
assert.match(RELEASE_VERSION, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, "stable release required")
const [major, minor, patch] = RELEASE_VERSION.split(".").map(BigInt)
assert.ok(major > 0n || minor > 28n || (minor === 28n && patch > 2n), "version must exceed 0.28.2")
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim()
assert.equal(git("rev-parse", "HEAD"), GITHUB_SHA)
assert.equal(git("rev-parse", "refs/tags/v" + RELEASE_VERSION + "^{commit}"), GITHUB_SHA, "tag must point at selected main commit")
const result = await fetch("https://registry.npmjs.org/effect-ui-route-tree", {redirect:"error", signal:AbortSignal.timeout(15000)})
assert.equal(result.status, 200, "cannot confirm existing registry package")
const pkg = await result.json()
assert.equal(pkg.name, manifest.name)
assert.ok(pkg.versions && Object.keys(pkg.versions).length, "missing registry versions")
assert.ok(!Object.hasOwn(pkg.versions, RELEASE_VERSION), "version already published")
