import assert from "node:assert/strict"
import test from "node:test"
import {Route,Router} from "@effect/ui"
import {Effect,Queue,Schema,Stream} from "effect"
import {data,define} from "effect-ui-route-tree"
import {shareRefreshableSection,shareSection} from "effect-ui-route-tree/effect-ui"

const run=(routes,url,body)=>Effect.runPromise(Effect.scoped(body).pipe(Effect.provide(Router.memory({routes,url})),Effect.timeout("5 seconds")))
const countParse=codec=>{
 const calls=[],parse=codec.parse
 codec.parse=url=>{calls.push(url);return parse(url)}
 return calls
}
const watching=session=>Effect.gen(function*(){
 const events=yield* Queue.unbounded()
 yield* session.changes.pipe(Stream.filter(e=>e._tag==="Outside"||e.snapshot.boundary._tag==="Ready"),
  Stream.runForEach(e=>Queue.offer(events,e)),Effect.forkScoped({startImmediately:true}))
 return events
})

test("wide dashboard: each unrelated section decodes once while all distinct anchor changes remain observable",()=>{
 const width=24,anchors=12
 const panels=Object.fromEntries(Array.from({length:width},(_,i)=>[`Panel${i}`,Route.make(`/admin/panel-${i}`)]))
 const routes=Route.union({Dashboard:Route.make("/admin/dashboard"),...panels})
 const href="/admin/dashboard?source=a%2Bb"
 return run(routes,href,Effect.gen(function*(){
  const router=yield* Router.Router,all=[]
  for(const [tag,route] of Object.entries(panels)){
   const codec=Route.union({[tag]:route}),calls=countParse(codec)
   let selects=0
   const node=define().root(tag,()=>"",()=>Effect.die("unrelated read"))
   const session=yield* shareSection(codec,()=>{selects++;return node})
   const events=yield* watching(session)
   const first=yield* Queue.take(events)
   assert.equal(first._tag,"Outside")
   all.push({events,calls,selects:()=>selects})
  }
  for(let i=0;i<anchors;i++){
   const hash=`#section-${i}`
   yield* router.navigate(href+hash)
   for(const {events} of all){
    const next=yield* Queue.take(events)
    assert.equal(next._tag,"Outside")
    assert.equal(next.location.hash,hash)
    assert.equal(next.location.seq,0)
   }
   yield* router.navigate(href+hash)
  }
  assert.ok(all.every(x=>x.selects()===0))
  const count=all.reduce((sum,x)=>sum+x.calls.length,0)
  assert.equal(count,width,`section parse calls: ${count}; expected ${width} for ${anchors} distinct fragments`)
  assert.ok(all.every(x=>x.calls[0]===href))
 }))
})

test("warm dynamic office: outside anchor updates are cheap, but entry, departure and refresh retain admission semantics",()=>{
 const routes=Route.union({Overview:Route.make("/office"),Record:Route.make("/office/record/:id",{params:{id:Schema.Int}})})
 const codec=Route.union({Record:routes.routes.Record}),calls=countParse(codec)
 return run(routes,"/office/record/41",Effect.gen(function*(){
  const router=yield* Router.Router,selects=[],guards=[],reads=[],releases=[]
  const tree=define()
  const owner=tree.root("office",()=>"office",()=>Effect.succeed("office"))
  const leaf=tree.child(owner,"record",r=>String(r.params.id),(r,parent)=>Effect.acquireRelease(
   Effect.sync(()=>{reads.push(r.params.id);return `${parent}/${r.params.id}`}),
   ()=>Effect.sync(()=>releases.push(r.params.id))),{beforeLoad:r=>Effect.sync(()=>guards.push(r.params.id))})
  const session=yield* shareRefreshableSection(codec,r=>{selects.push(r.params.id);return leaf})
  const events=yield* watching(session)
  const first=yield* Queue.take(events)
  assert.equal(data(first.snapshot,leaf),"office/41")
  yield* router.navigate("/office")
  assert.equal((yield* Queue.take(events))._tag,"Outside")
  for(const hash of ["#details","#history","#meta"]){
   yield* router.navigate("/office"+hash)
   assert.equal((yield* Queue.take(events)).location.hash,hash)
  }
  yield* router.navigate("/office/record/42")
  const entered=yield* Queue.take(events)
  assert.equal(data(entered.snapshot,leaf),"office/42")
  assert.equal(yield* session.refresh("record",{timeout:500}),"Ready")
  assert.equal(data((yield* Queue.take(events)).snapshot,leaf),"office/42")
  assert.deepEqual(selects,[41,42,42])
  assert.deepEqual(guards,[41,42,42])
  assert.deepEqual(reads,[41,42,42])
  assert.deepEqual(releases,[41,42])
  assert.deepEqual(calls,["/office/record/41","/office","/office/record/42","/office/record/42"])
 }))
})

test("negative: each real navigation must decode again, including a return to the same previous outside URL",()=>{
 const routes=Route.union({Away:Route.make("/away/:id",{params:{id:Schema.Int}}),Report:Route.make("/report")})
 const codec=Route.union({Report:routes.routes.Report}),calls=countParse(codec)
 return run(routes,"/away/1",Effect.gen(function*(){
  const router=yield* Router.Router,report=define().root("report",()=>"",()=>Effect.die("outside read"))
  const session=yield* shareSection(codec,()=>report),events=yield* watching(session)
  assert.equal((yield* Queue.take(events)).location.url,"/away/1")
  yield* router.navigate("/away/2")
  assert.equal((yield* Queue.take(events)).location.url,"/away/2")
  yield* router.back
  assert.equal((yield* Queue.take(events)).location.url,"/away/1")
  assert.deepEqual(calls,["/away/1","/away/2","/away/1"])
 }))
})
