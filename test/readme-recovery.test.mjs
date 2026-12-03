import assert from "node:assert/strict"
import test from "node:test"
import {spawnSync} from "node:child_process"
import {mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from "node:fs"
import {createRequire} from "node:module"
import {dirname,join,resolve} from "node:path"
import {fileURLToPath} from "node:url"
import {Route,Router} from "@effect/ui"
import {Effect,Exit,Queue,Scope,Stream} from "effect"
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

test("the documented blocked navigation recipe resumes only after confirmation, without a force option",()=>coldConsumer(({file,compile,dir})=>{
 const code=snippet("Resume a blocked navigation")
 const path=file("resume",code)
 assertCompiles(compile,path)
 const result=spawnSync(process.execPath,[path],{cwd:dir,encoding:"utf8",timeout:5000})
 assert.equal(result.status,0,result.stdout+result.stderr)
 assert.deepEqual(JSON.parse(result.stdout),{
  blocked:"blocked",unchanged:true,whileBlocked:{editorReads:1,editorReleases:0,reviewReads:0},
  resumed:"navigated",newVisit:true,receipt:"Ready",editorReads:1,editorReleases:1,reviewReads:1
 })
 const misuse=code.replace("router.navigate(destination)","router.navigate(destination, { force: true })")
 assert.notEqual(misuse,code)
 const rejected=compile(file("force",misuse))
 assert.notEqual(rejected.status,0)
 assert.match(rejected.stdout+rejected.stderr,/TS2353/)
 assert.match(rejected.stdout+rejected.stderr,/force/)
 const stale=code.replace("if (router.location().seq !== proposal.from", "editRevision++\n  if (router.location().seq !== proposal.from")
 assert.notEqual(stale,code)
 const staleResult=spawnSync(process.execPath,[file("stale",stale)],{cwd:dir,encoding:"utf8",timeout:5000})
 assert.equal(staleResult.status,0,staleResult.stdout+staleResult.stderr)
 assert.deepEqual(JSON.parse(staleResult.stdout),{status:"Stale",editorReads:1,editorReleases:0,reviewReads:0})
}))

test("holdout: releasing one editor block does not bypass a second owner or acknowledge the target visit",()=>{
 const routes=Route.union({A:Route.make("/a"),B:Route.make("/b")})
 return Effect.runPromise(Effect.scoped(Effect.gen(function*(){
  const router=yield* Router.Router,owner=yield* Effect.scope,out=yield* Queue.unbounded(),d=define()
  let aReads=0,bReads=0,releases=0
  const a=d.root("a",()=>"",()=>Effect.acquireRelease(Effect.sync(()=>++aReads),()=>Effect.sync(()=>++releases)))
  const b=d.root("b",()=>"",()=>Effect.sync(()=>++bReads))
  const section=yield* shareRefreshableSection(routes,r=>r._tag==="A"?a:b)
  yield* section.changes.pipe(Stream.filter(e=>e._tag==="Matched"&&e.snapshot.boundary._tag==="Ready"),
   Stream.runForEach(e=>Queue.offer(out,e.snapshot.location._tag)),Effect.forkScoped({startImmediately:true}))
  assert.equal(yield* Queue.take(out),"A")
  const from=router.location().seq,left=yield* Scope.fork(owner),right=yield* Scope.fork(owner)
  yield* Scope.provide(router.block("editor"),left)
  yield* Scope.provide(router.block("dialog"),right)
  assert.equal(yield* router.push(routes.B()),"blocked")
  yield* Scope.close(left,Exit.void)
  assert.equal(yield* router.push(routes.B()),"blocked")
  assert.equal(router.location().seq,from)
  // This is the old editor's receipt, not a loaded destination.
  assert.equal(yield* section.awaitVisit(from,{timeout:500}),"Ready")
  assert.deepEqual([aReads,bReads,releases],[1,0,0])
  yield* Scope.close(right,Exit.void)
  assert.equal(yield* router.push(routes.B()),"navigated")
  const committed=router.location().seq
  assert.notEqual(committed,from)
  assert.equal(yield* section.awaitVisit(committed,{timeout:500}),"Ready")
  assert.equal(yield* Queue.take(out),"B")
  assert.deepEqual([aReads,bReads,releases],[1,1,1])
 })).pipe(Effect.provide(Router.memory({routes,url:"/a"})),Effect.timeout("2 seconds")))
})
