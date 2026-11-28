import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"

function run(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, {encoding:"utf8", ...options})
  assert.ifError(result.error)
  return result
}
const lint = resolve("node_modules/.bin/commitlint")
assert.equal(run(lint, [], {input:"fix(router): retain a scope\n"}).status, 0)
assert.equal(run(lint, [], {input:"bad title\n"}).status, 1)
const work = mkdtempSync(join(tmpdir(), "route-release-test-"))
try {
  for (const file of ["package.json","package-lock.json"]) cpSync(file, join(work,file))
  mkdirSync(join(work,".changeset"))
  cpSync(".changeset/config.json",join(work,".changeset/config.json"))
  symlinkSync(resolve("node_modules"),join(work,"node_modules"),"dir")
  writeFileSync(join(work,".changeset/probe.md"), '---\n"effect-ui-route-tree": patch\n---\nVerify the disposable patch.\n')
  const manifest = JSON.parse(readFileSync("package.json"))
  const [major,minor,patch] = manifest.version.split(".").map(Number)
  const expected = [major,minor,patch+1].join(".")
  const bump = run("npm",["run","release:version"],{cwd:work,env:{...process.env,npm_config_offline:"true"}})
  assert.equal(bump.status,0,bump.stderr+bump.stdout)
  const json = name => JSON.parse(readFileSync(join(work,name)))
  assert.equal(json("package.json").version,expected)
  assert.equal(json("package-lock.json").packages[""].version,expected)
  assert.equal(json("package-lock.json").version,expected)
  assert.ok(readFileSync(join(work,"CHANGELOG.md"),"utf8").includes("Verify the disposable patch."))
  // Exercise the retired-version floor even after main moves beyond it.
  writeFileSync(join(work,"package.json"), JSON.stringify({...manifest,version:"0.28.2"}))
  const guard = run(process.execPath,[resolve("scripts/release-guard.mjs")],{cwd:work,env:{
    ...process.env,GITHUB_REF:"refs/heads/main",GITHUB_EVENT_NAME:"workflow_dispatch",RELEASE_VERSION:"0.28.2"
  }})
  assert.equal(guard.status,1)
  assert.match(guard.stderr,/version must exceed 0\.28\.2/)
  console.log("Title accepted and rejected; disposable changelog and lock match "+expected+"; existing version rejected before registry access.")
} finally { rmSync(work,{recursive:true,force:true}) }
