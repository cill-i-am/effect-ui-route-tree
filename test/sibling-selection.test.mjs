import assert from "node:assert/strict"
import test from "node:test"
import {spawnSync} from "node:child_process"
import {readFileSync} from "node:fs"
import {join} from "node:path"
import {coldConsumer,assertCompiles} from "./cold-consumer.mjs"
import {fileURLToPath} from "node:url"

const root=fileURLToPath(new URL("../",import.meta.url))
const fixture=readFileSync(join(root,"test/sibling-selection-case.mts"),"utf8")
const basic=fixture.split("// Alternative definitions")[0]

test("cold sibling selection errors name the conflicting route tags, not an internal parent",()=>coldConsumer(({file,compile,dir})=>{
  const positive=file("positive",basic)
  const swapped=basic.replace('Invoice:r=>atRoute(r,invoice),Order:r=>atRoute(r,order)','Invoice:r=>atRoute(r,order),Order:r=>atRoute(r,invoice)')
  assert.notEqual(swapped,basic)
  const negative=file("negative",swapped)
  for(const exact of [true,false]){
   const valid=compile(positive,exact)
   assert.equal(valid.status,0,valid.stdout+valid.stderr)
   const rejected=compile(negative,exact),diagnostic=rejected.stdout+rejected.stderr
   assert.notEqual(rejected.status,0)
   assert.equal((diagnostic.match(/error TS2345:/g)||[]).length,2,diagnostic)
   assert.equal((diagnostic.match(/property '_tag' has conflicting types/g)||[]).length,2,diagnostic)
   assert.doesNotMatch(diagnostic,/Types of property 'parent'|Consider adding 'undefined'/)
   assert.match(diagnostic,/"Invoice".*"Order"/s)
  }
  const result=spawnSync(process.execPath,[positive],{cwd:dir,encoding:"utf8",timeout:5000})
  assert.equal(result.status,0,result.stdout+result.stderr)
  assert.deepEqual(JSON.parse(result.stdout),[["invoice:7",null],[null,"order:7"]])
}))

test("holdout: alternative compatible segments preserve all service requirements and the existing explicit generic form",()=>coldConsumer(({file,compile})=>{
 const path=file("alternatives",fixture)
 assertCompiles(compile,path)
}))
