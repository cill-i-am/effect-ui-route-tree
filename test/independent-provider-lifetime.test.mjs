import assert from "node:assert/strict"
import test from "node:test"
import {Context,Deferred,Effect,Layer,Queue,Stream} from "effect"
import {data,define,resolve,unavailable} from "effect-ui-route-tree"

const Service=Context.Service("test/ScopedProvider")
const run=effect=>Effect.runPromise(Effect.scoped(effect).pipe(Effect.timeout("3 seconds")))

function abandon(group){
 return run(Effect.gen(function*(){
  const events=yield* Queue.unbounded(),settled=yield* Queue.unbounded(),started=yield* Queue.unbounded()
  const closing=yield* Queue.unbounded(),release=yield* Deferred.make(),used=[],closed=[],d=define()
  const owner=d.provide(undefined,"provider",{deps:r=>r,layer:r=>Layer.effect(Service,
   r==="B"?Effect.fail(unavailable("Provider unavailable")):Effect.acquireRelease(
    Effect.sync(()=>({r,open:true})),lease=>Effect.sync(()=>{lease.open=false;closed.push(lease.r)})))})
  const read=name=>r=>Effect.gen(function*(){
   const lease=yield* Service
   if(r==="A"){
    yield* Effect.addFinalizer(()=>Effect.gen(function*(){
     yield* Queue.offer(closing,name)
     yield* Deferred.await(release)
     used.push([name,lease.open])
    }))
    yield* Queue.offer(started,name)
    yield* Effect.never
   }
   return `${name}:${lease.r}`
  })
  const first=d.independent(owner,"first",{deps:r=>r,load:read("first")})
  const leaf=group?d.independent(first,"second",{deps:r=>r,load:read("second")}):first
  yield* resolve(Stream.fromQueue(events),()=>leaf).pipe(Stream.filter(s=>s.boundary._tag!=="Pending"),
   Stream.runForEach(s=>Queue.offer(settled,s)),Effect.forkScoped({startImmediately:true}))
  yield* Queue.offer(events,"A")
  const began=[yield* Queue.take(started)]
  if(group)began.push(yield* Queue.take(started))
  assert.deepEqual(began.sort(),group?["first","second"]:["first"])
  yield* Queue.offer(events,"B")
  yield* Queue.take(closing)
  yield* Effect.yieldNow
  yield* Deferred.succeed(release,undefined)
  const failure=yield* Queue.take(settled)
  assert.deepEqual([failure.location,failure.boundary._tag,failure.boundary.segment],["B","Failed","provider"])
  assert.deepEqual(used.sort((a,b)=>a[0].localeCompare(b[0])),group?[["first",true],["second",true]]:[["first",true]])
  assert.deepEqual(closed,["A"])
  yield* Queue.offer(events,"C")
  const ready=yield* Queue.take(settled)
  assert.deepEqual([ready.location,ready.boundary._tag,data(ready,leaf)],["C","Ready",group?"second:C":"first:C"])
 }))
}

test("primary: departing provider remains live through a pending independent client's cleanup",()=>abandon(false))
test("holdout: an independent critical group drains both service borrowers before provider retirement",()=>abandon(true))

test("negative: a failed independent child does not dispose its retained provider",()=>run(Effect.gen(function*(){
 const events=yield* Queue.unbounded(),settled=yield* Queue.unbounded(),d=define()
 let opened=0,closed=0
 const parent=d.provide(undefined,"retain",{deps:()=>"stable",layer:()=>Layer.effect(Service,Effect.acquireRelease(
  Effect.sync(()=>({open:true,number:++opened})),lease=>Effect.sync(()=>{lease.open=false;closed++})))})
 const child=d.independent(parent,"optional",{deps:r=>r,load:r=>Effect.gen(function*(){
  const lease=yield* Service
  assert.equal(lease.open,true)
  if(r==="bad")return yield* Effect.fail(unavailable("Detail not available"))
  return lease.number
 })})
 yield* resolve(Stream.fromQueue(events),()=>child).pipe(Stream.filter(s=>s.boundary._tag!=="Pending"),
  Stream.runForEach(s=>Queue.offer(settled,s)),Effect.forkScoped({startImmediately:true}))
 yield* Queue.offer(events,"bad")
 const failed=yield* Queue.take(settled)
 assert.deepEqual([failed.boundary._tag,failed.boundary.segment,failed.frames.length],["Failed","optional",1])
 assert.deepEqual([opened,closed],[1,0])
 yield* Queue.offer(events,"good")
 const ready=yield* Queue.take(settled)
 assert.equal(ready.boundary._tag,"Ready")
 assert.equal(data(ready,child),1)
 assert.deepEqual([opened,closed],[1,0])
})))
