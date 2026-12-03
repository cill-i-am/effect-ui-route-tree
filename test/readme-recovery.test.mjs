import assert from "node:assert/strict"
import test from "node:test"
import {spawnSync} from "node:child_process"
import {mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from "node:fs"
import {createRequire} from "node:module"
import {dirname,join,resolve} from "node:path"
import {fileURLToPath} from "node:url"
import {Route,Router} from "@effect/ui"
import {Effect,Queue,Stream} from "effect"
import {define,unavailable} from "effect-ui-route-tree"
import {shareRefreshableSection} from "effect-ui-route-tree/effect-ui"

const root=fileURLToPath(new URL("../",import.meta.url))
const readme=readFileSync(join(root,"README.md"),"utf8")
const typescript=createRequire(import.meta.url).resolve("typescript/package.json")
const tsc=resolve(dirname(typescript),JSON.parse(readFileSync(typescript,"utf8")).bin.tsc)

function snippet(title){
 const section=readme.split(`\n## ${title}\n`)[1]?.split("\n## ")[0]
 const code=section?.match(/\n```ts\n([\s\S]*?)\n```/)?.[1]
 assert.ok(code,`Missing TypeScript recipe: ${title}`)
 return code
}

function coldConsumer(body){
 const dir=mkdtempSync(join(root,"dist",".readme-consumer-"))
 try{
  writeFileSync(join(dir,"package.json"),JSON.stringify({name:"readme-consumer",private:true,type:"module"}))
  mkdirSync(join(dir,"node_modules"))
  symlinkSync(root,join(dir,"node_modules","effect-ui-route-tree"),"junction")
  const file=(name,text)=>{const path=join(dir,`${name}.mts`);writeFileSync(path,text);return path}
  const compile=(path,exact=true)=>spawnSync(process.execPath,[tsc,"--ignoreConfig","--noEmit","--strict","--noUncheckedIndexedAccess",
   "--exactOptionalPropertyTypes",String(exact),"--skipLibCheck","--verbatimModuleSyntax","--target","ES2023",
   "--module","NodeNext","--moduleResolution","NodeNext",path],{cwd:dir,encoding:"utf8"})
  body({file,compile,dir})
 }finally{rmSync(dir,{recursive:true,force:true})}
}
function assertCompiles(compile,path){
 for(const exact of [true,false]){
  const result=compile(path,exact)
  assert.equal(result.status,0,result.stdout+result.stderr)
 }
}

test("the original Describe a branch recipe compiles through the consumer export map",()=>coldConsumer(({file,compile})=>{
 assertCompiles(compile,file("describe",snippet("Describe a branch")))
}))

test("the documented scoped recovery recipe runs and a RouteIssue is not a RetryTicket",()=>coldConsumer(({file,compile,dir})=>{
 const code=snippet("Recover a failed nested loader")
 const path=file("recover",code)
 assertCompiles(compile,path)
 const result=spawnSync(process.execPath,[path],{cwd:dir,encoding:"utf8",timeout:5000})
 assert.equal(result.status,0,result.stdout+result.stderr)
 assert.deepEqual(JSON.parse(result.stdout),{
  failure:"Unavailable",owner:"activity",projectWhileFailed:"Project 41",receipt:"Ready",
  activity:"Activity for Project 41",parentReads:1,activityReads:2,stale:"Rejected"
 })
 const misuse=code.replace("section.refresh(failed.retry,","section.refresh(failed.issue,")
 assert.notEqual(misuse,code,"the misuse must actually alter the recipe")
 const rejected=compile(file("misuse",misuse))
 assert.notEqual(rejected.status,0)
 assert.match(rejected.stdout+rejected.stderr,/TS2345/)
}))

test("holdout: retrying a failed ancestor admits its descendant only after recovery",()=>{
 const routes=Route.union({Detail:Route.make("/detail")})
 return Effect.runPromise(Effect.scoped(Effect.gen(function*(){
 const d=define(),out=yield* Queue.unbounded()
 let parentReads=0,childReads=0
 const parent=d.root("parent",()=>"",()=>Effect.suspend(()=>++parentReads===1
  ?Effect.fail(unavailable("Temporarily unavailable")):Effect.succeed("record")))
 const child=d.child(parent,"child",()=>"",()=>Effect.sync(()=>++childReads))
 const section=yield* shareRefreshableSection(routes,()=>child)
 yield* section.changes.pipe(Stream.filter(e=>e._tag==="Matched"&&e.snapshot.boundary._tag!=="Pending"),
  Stream.runForEach(e=>Queue.offer(out,e.snapshot.boundary)),Effect.forkScoped({startImmediately:true}))
 const failed=yield* Queue.take(out)
 assert.equal(failed._tag,"Failed")
 assert.equal(failed.segment,"parent")
 assert.deepEqual([parentReads,childReads],[1,0])
 assert.equal(yield* section.refresh(failed.retry,{timeout:500}),"Ready")
 assert.equal((yield* Queue.take(out))._tag,"Ready")
 assert.deepEqual([parentReads,childReads],[2,1])
 })).pipe(Effect.provide(Router.memory({routes,url:"/detail"})),Effect.timeout("2 seconds")))
})
