import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync, renameSync } from "node:fs"
import { join } from "node:path"

// Run after npm test in a fresh checkout. Pack once and inspect those actual bytes.
const dir = process.argv[2]
assert.ok(dir, "supply an existing output directory")
const [pack] = JSON.parse(execFileSync("npm", ["pack", "--ignore-scripts", "--json", "--pack-destination", dir], {encoding:"utf8"}))
const manifest = JSON.parse(readFileSync("package.json"))
assert.equal(pack.name, "effect-ui-route-tree")
assert.equal(pack.version, manifest.version)
const file = join(dir, pack.filename)
const tar = (...args) => execFileSync("tar", args, {encoding:"utf8"})
const files = tar("-tzf", file).trim().split("\n").sort()
assert.deepEqual(files, pack.files.map(f => "package/" + f.path).sort())
const contents = path => tar("-xOzf", file, "package/" + path)
assert.deepEqual(JSON.parse(contents("package.json")), manifest)
for (const path of ["LICENSE","README.md","AGENTS.md"]) assert.equal(contents(path), readFileSync(path,"utf8"))
for (const path of files) assert.match(path, /^package\/(?:package\.json|LICENSE|README\.md|AGENTS\.md|dist\/(?:[\w-]+\/)*[\w-]+\.(?:js|d\.ts))$/)
for (const entry of Object.values(manifest.exports)) {
  for (const path of Object.values(entry)) assert.ok(files.includes("package/" + path.slice(2)), path)
}
const hash = createHash("sha256").update(readFileSync(file)).digest("hex")
renameSync(file, join(dir,"candidate.tgz"))
console.error(pack.name+"@"+pack.version+" · "+files.length+" files\n"+files.join("\n"))
console.log(hash)
