import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdir, readFile, rename } from "node:fs/promises"
import { fileURLToPath } from "node:url"

const root=new URL("../../",import.meta.url),vendor=new URL("./vendor/",import.meta.url)
await mkdir(vendor,{recursive:true})
const [pack]=JSON.parse(execFileSync("npm",["pack","--ignore-scripts","--json","--pack-destination",fileURLToPath(vendor)],{cwd:root,encoding:"utf8"}))
assert.equal(pack.name,"effect-ui-route-tree")
const archive=new URL(pack.filename,vendor)
const sha256=createHash("sha256").update(await readFile(archive)).digest("hex")
// A content-specific filename avoids npm reusing stale metadata when the
// checkout advances without a version bump. Never publish this archive.
const exact=new URL(`route-tree-${sha256}.tgz`,vendor)
await rename(archive,exact)
execFileSync("npm",["install","--no-save","--ignore-scripts","--no-audit","--no-fund",fileURLToPath(exact)],{cwd:import.meta.dirname,stdio:"inherit"})
console.log(`Installed ${pack.name}@${pack.version} from this checkout (${sha256})`)
