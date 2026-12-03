import assert from "node:assert/strict"
import test from "node:test"
import {Route,Router} from "@effect/ui"
import {Effect,Queue,Schema,Stream} from "effect"
import {define} from "effect-ui-route-tree"
import {shareSection} from "effect-ui-route-tree/effect-ui"

const scenario=independent=>{
 const routes=Route.union({
  Report:Route.make("/groups/:group/notes/:note",{params:{group:Schema.String,note:Schema.String}}),
  Aggregate:Route.make("/groups/all/notes/:note",{params:{note:Schema.String}})
 })
 // A separately constructed union can intentionally reinterpret the host URL,
 // even if it happens to contain an identical route definition.
 const section=independent?Route.union({Report:routes.routes.Report}):routes.subset(["Report"])
 return Effect.runPromise(Effect.scoped(Effect.gen(function*(){
  const router=yield* Router.Router,events=yield* Queue.unbounded(),reads=[],released=[]
  const leaf=define().root("report",r=>r.params.group,r=>Effect.acquireRelease(
   Effect.sync(()=>{reads.push(r.params.group);return r.params.group}),
   ()=>Effect.sync(()=>released.push(r.params.group))))
  const session=yield* shareSection(section,()=>leaf)
  yield* session.changes.pipe(Stream.filter(e=>e._tag==="Outside"||e.snapshot.boundary._tag==="Ready"),
   Stream.runForEach(e=>Queue.offer(events,e)),Effect.forkScoped({startImmediately:true}))
  const first=yield* Queue.take(events),initial=router.location().route
  assert.equal(first.snapshot.location.params.group,"east")
  yield* router.navigate("/groups/all/notes/brief")
  assert.equal(router.location().route._tag,"Aggregate")
  const next=yield* Queue.take(events)
  if(independent){
   assert.equal(next._tag,"Matched")
   assert.equal(next.snapshot.location._tag,"Report")
   assert.equal(next.snapshot.location.params.group,"all")
   assert.deepEqual(reads,["east","all"])
  }else{
   assert.equal(next._tag,"Outside")
   assert.equal(next.location.route,router.location().route)
   assert.equal(first.snapshot.location,initial)
   assert.deepEqual(reads,["east"])
  }
  assert.deepEqual(released,["east"])
  yield* router.back
  const back=yield* Queue.take(events)
  assert.equal(back.snapshot.location.params.group,"east")
  assert.deepEqual(reads,independent?["east","all","east"]:["east","east"])
 })).pipe(Effect.provide(Router.memory({routes,url:"/groups/east/notes/brief"})),Effect.timeout("3 seconds")))
}

test("native subsets cannot claim literal siblings selected by the host",()=>scenario(false))
test("an independently constructed codec can reinterpret the same host URL",()=>scenario(true))
