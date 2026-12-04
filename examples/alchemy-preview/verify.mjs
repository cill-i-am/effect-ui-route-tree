import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { readFile, stat } from "node:fs/promises"
import { setTimeout as sleep } from "node:timers/promises"
import { buildInChild } from "@alchemy.run/frontend-frameworks/effect-ui/source"
import { effectUIAssetDefaults } from "@alchemy.run/frontend-frameworks/effect-ui/cloudflare"
import * as NodeServices from "@effect/platform-node/NodeServices"
import * as Effect from "effect/Effect"

const root=import.meta.dirname
const source=JSON.parse(await readFile(new URL("../../package.json",import.meta.url),"utf8"))
for(const [name,version] of [["effect-ui-route-tree",source.version],["effect","4.2.0"],["alchemy","2.0.0-beta.88"],["@alchemy.run/frontend-frameworks","2.0.0-beta.88"],["workerd","1.20261117.1"]]){
  const manifest=JSON.parse(await readFile(new URL(`./node_modules/${name}/package.json`,import.meta.url),"utf8"))
  assert.equal(manifest.version,version,name)
}
// Directly invoke the published, pure build child. No stack, remote resource,
// cloud account, service credentials or provider state are involved.
const output=await Effect.runPromise(buildInChild({rootDir:root,compatibilityDate:"2026-11-17",compatibilityFlags:[],main:undefined}).pipe(Effect.provide(NodeServices.layer)))
assert.ok(output.serverModules?.some(m=>m.name==="server/index.js"),"SSR Worker missing")
assert.equal(effectUIAssetDefaults(output,undefined),undefined)
await assert.rejects(stat(new URL("./dist/client/index.html",import.meta.url)),{code:"ENOENT"})

const port=process.env.PREVIEW_PORT??"48982"
assert.match(port,/^[0-9]{1,5}$/)
const worker=spawn("./node_modules/.bin/workerd",["serve","preview.capnp","--socket-addr",`preview=127.0.0.1:${port}`],{cwd:root,detached:true,stdio:["ignore","pipe","pipe"]})
let logs=""
worker.stdout.on("data",b=>logs+=b.toString());worker.stderr.on("data",b=>logs+=b.toString())
const get=route=>fetch(`http://127.0.0.1:${port}${route}`,{redirect:"manual",signal:AbortSignal.timeout(3000)})
try{
  let ready=false
  for(let i=0;i<80;i++){
    if(worker.exitCode!==null)break
    try {const response=await get("/");await response.text();if(response.ok){ready=true;break}}catch{}
    await sleep(50)
  }
  assert.ok(ready,`Worker unavailable: ${logs}`)
  const deep=await get("/projects/41/activity/entries/2?scope=team")
  assert.equal(deep.status,200);assert.match(await deep.text(),/Survey brief approved · team/)
  assert.equal(deep.headers.get("x-desk-opened"),"1");assert.equal(deep.headers.get("x-desk-closed"),"1")
  const redirect=await get("/latest");assert.equal(redirect.status,302);assert.equal(redirect.headers.get("location"),"/projects/41");await redirect.text()
  for(const [path,status,opened] of [["/projects/42",404,"0"],["/projects/0",403,"0"],["/projects/41/activity/entries/99",404,"1"],["/not-a-page",404,"0"]]){
    const response=await get(path);assert.equal(response.status,status,path);await response.text()
    assert.equal(response.headers.get("x-desk-opened"),opened,path);assert.equal(response.headers.get("x-desk-closed"),opened,path)
  }
  console.log("ALCHEMY_PREVIEW_VERIFIED: generated Worker, typed deep link, 302, 403, 404, balanced request scopes")
}finally{
  try{process.kill(-worker.pid,"SIGTERM")}catch{}
}
