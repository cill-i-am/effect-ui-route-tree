import assert from "node:assert/strict"
import test from "node:test"
import {Route,Router} from "@effect/ui"
import {Deferred,Effect,Fiber,Queue,Schema,Stream} from "effect"
import {data,define,unavailable} from "effect-ui-route-tree"
import {shareRefreshableSection} from "effect-ui-route-tree/effect-ui"

const options={timeout:1000}
const run=(routes,url,work)=>Effect.runPromise(Effect.scoped(work).pipe(Effect.provide(Router.memory({routes,url})),Effect.timeout("3 seconds")))
const observeReady=section=>Effect.gen(function*(){
 const ready=yield* Queue.unbounded()
 yield* section.changes.pipe(Stream.filter(e=>e._tag==="Matched"&&e.snapshot.boundary._tag==="Ready"),
  Stream.runForEach(e=>Queue.offer(ready,e.snapshot)),Effect.forkScoped({startImmediately:true}))
 return ready
})

test("a terminal visit waiter can submit the next refresh after the previous attempt settles",()=>{
 const routes=Route.union({Detail:Route.make("/detail")})
 return run(routes,"/detail",Effect.gen(function*(){
  const router=yield* Router.Router,started=yield* Deferred.make(),permit=yield* Deferred.make()
  let reads=0
  const leaf=define().root("detail",()=>"",()=>Effect.gen(function*(){
   const generation=++reads
   if(generation===2){yield* Deferred.succeed(started,undefined);yield* Deferred.await(permit)}
   return generation
  }))
  const section=yield* shareRefreshableSection(routes,()=>leaf),ready=yield* observeReady(section)
  assert.equal(data(yield* Queue.take(ready),leaf),1)
  const first=yield* section.refresh(leaf.id,options).pipe(Effect.forkScoped({startImmediately:true}))
  yield* Deferred.await(started)
  const waiter=yield* Effect.gen(function*(){
   const visit=yield* section.awaitVisit(router.location().seq,options)
   return [visit,yield* section.refresh(leaf.id,options)]
  }).pipe(Effect.forkScoped({startImmediately:true}))
  yield* Deferred.succeed(permit,undefined)
  const result=yield* Fiber.join(waiter)
  assert.equal(yield* Fiber.join(first),"Ready")
  assert.deepEqual(result,["Ready","Ready"])
  assert.equal(reads,3)
  assert.equal(data((yield* section.current).value.snapshot,leaf),3)
 }))
})

test("holdout: a failed nested refresh wakes an editor that can immediately use the owning retry ticket",()=>{
 const routes=Route.union({Detail:Route.make("/projects/:id/activity",{params:{id:Schema.Int}})})
 return run(routes,"/projects/41/activity",Effect.gen(function*(){
  const router=yield* Router.Router,started=yield* Deferred.make(),permit=yield* Deferred.make()
  const reads=[],owners=[],d=define()
  const project=d.fromDeps(undefined,"project",{deps:r=>r.params.id,load:id=>Effect.sync(()=>{owners.push(id);return id})})
  const activity=d.child(project,"activity",()=>"activity",(_,id)=>Effect.gen(function*(){
   reads.push(id)
   if(reads.length===2){yield* Deferred.succeed(started,undefined);yield* Deferred.await(permit);return yield* Effect.fail(unavailable("Activity temporarily unavailable"))}
   return `activity:${id}:${reads.length}`
  }))
  const section=yield* shareRefreshableSection(routes,()=>activity),ready=yield* observeReady(section)
  assert.equal(data(yield* Queue.take(ready),activity),"activity:41:1")
  const first=yield* section.refresh(activity.id,options).pipe(Effect.forkScoped({startImmediately:true}))
  yield* Deferred.await(started)
  const waiter=yield* Effect.gen(function*(){
   const visit=yield* section.awaitVisit(router.location().seq,options)
   const current=yield* section.current
   assert.equal(current.value._tag,"Matched")
   const failed=current.value.snapshot
   assert.equal(failed.boundary._tag,"Failed")
   assert.equal(failed.boundary.segment,"activity")
   assert.equal(data(failed,project),41)
   return [visit,yield* section.refresh(failed.boundary.retry,options)]
  }).pipe(Effect.forkScoped({startImmediately:true}))
  yield* Deferred.succeed(permit,undefined)
  const result=yield* Fiber.join(waiter)
  assert.equal(yield* Fiber.join(first),"Failed")
  assert.deepEqual(result,["Failed","Ready"])
  assert.equal(data((yield* section.current).value.snapshot,activity),"activity:41:3")
  assert.deepEqual(reads,[41,41,41])
  assert.deepEqual(owners,[41])
 }))
})

test("negative: a refresh whose loader is still live retains the single caller reservation",()=>{
 const routes=Route.union({Home:Route.make("/")})
 return run(routes,"/",Effect.gen(function*(){
  const started=yield* Deferred.make(),permit=yield* Deferred.make();let reads=0
  const leaf=define().root("home",()=>"",()=>Effect.gen(function*(){
   if(++reads===2){yield* Deferred.succeed(started,undefined);yield* Deferred.await(permit)}
   return reads
  }))
  const section=yield* shareRefreshableSection(routes,()=>leaf),ready=yield* observeReady(section)
  yield* Queue.take(ready)
  const first=yield* section.refresh(leaf.id,options).pipe(Effect.forkScoped({startImmediately:true}))
  yield* Deferred.await(started)
  assert.equal(yield* section.refresh(leaf.id,options),"Rejected")
  assert.equal(reads,2)
  yield* Deferred.succeed(permit,undefined)
  assert.equal(yield* Fiber.join(first),"Ready")
  assert.equal(yield* section.refresh(leaf.id,options),"Ready")
  assert.equal(reads,3)
 }))
})
