import assert from "node:assert/strict"
import test from "node:test"
import {Route,Router} from "@effect/ui"
import {Effect,Fiber,Queue,Stream} from "effect"
import {define,unavailable} from "effect-ui-route-tree"
import {shareRefreshableSection} from "effect-ui-route-tree/effect-ui"
test("only a live refresh is witnessed, one valid retry works, and bad or unbounded commands do not read",()=>Effect.runPromise(Effect.scoped(Effect.gen(function*(){
 const R=Route.union({Home:Route.make("/")}),d=define(),received=yield* Queue.unbounded();let reads=0,fail=true
 const leaf=d.root("leaf",()=>"",()=>Effect.suspend(()=>{reads++;return fail?Effect.fail(unavailable("retry")):Effect.void}))
 const run=Effect.gen(function*(){
  const section=yield* shareRefreshableSection(R,()=>leaf),watch=yield* section.changes.pipe(Stream.filter(s=>s._tag==="Matched"&&s.snapshot.boundary._tag!=="Pending"),Stream.runForEach(s=>Queue.offer(received,s.snapshot.boundary)),Effect.forkScoped({startImmediately:true}))
  const failed=yield* Queue.take(received);assert.equal(failed._tag,"Failed")
  for(const bad of [undefined,null,{},4,"missing",[],["not-selected"],["leaf",undefined],Array(2),[failed.retry]]){assert.equal(yield* section.refresh(bad,{timeout:50}),"Rejected")}
  assert.equal(yield* section.refresh("leaf",{timeout:"Infinity"}),"Rejected");assert.equal(yield* section.refresh("leaf",{timeout:0}),"TimedOut");assert.equal(reads,1)
  const native=yield* Router.Router,seq=native.location().seq;yield* native.navigate("/#retry");yield* Effect.sleep(10);assert.equal(native.location().seq,seq);assert.equal(reads,1)
  fail=false;assert.equal(yield* section.refresh(failed.retry,{timeout:100}),"Ready");assert.equal(reads,2)
  assert.equal(yield* section.refresh(failed.retry,{timeout:100}),"Rejected")
  yield* Fiber.interrupt(watch);assert.equal(yield* section.refresh("leaf",{timeout:100}),"Rejected");assert.equal(reads,2)
 })
 yield* run.pipe(Effect.provide(Router.memory({routes:R,url:"/"})))
})).pipe(Effect.timeout(1500))))

test("passive visit waiters share a cell without owning route IO or one another's deadline",()=>Effect.runPromise(Effect.scoped(Effect.gen(function*(){
 const R=Route.union({Home:Route.make("/")}),received=yield* Queue.unbounded(),gate=yield* Queue.unbounded();let loads=0
 const leaf=define().root("home",()=>"home",()=>Effect.gen(function*(){loads++;yield* Queue.offer(received,true);return yield* Queue.take(gate)}))
 const s=yield* shareRefreshableSection(R,()=>leaf);assert.equal(yield* s.awaitVisit(0,{timeout:30}),"Inactive");assert.equal(loads,0)
 const owner=yield* Effect.forkScoped(Stream.runDrain(s.changes),{startImmediately:true});yield* Queue.take(received)
 for(const [seq,t] of [[-2,1],[0,Infinity],[NaN,20]])assert.equal(yield* s.awaitVisit(seq,{timeout:t}),"Rejected")
 assert.equal(yield* s.awaitVisit(10,{timeout:1}),"Abandoned")
 const long=yield* Effect.forkScoped(s.awaitVisit(0,{timeout:"1 second"}),{startImmediately:true}),cancel=yield* Effect.forkScoped(s.awaitVisit(0,{timeout:"1 second"}),{startImmediately:true});yield* Fiber.interrupt(cancel)
 assert.equal(yield* s.awaitVisit(0,{timeout:"12 millis"}),"TimedOut");assert.equal(loads,1);yield* Queue.offer(gate,undefined);assert.equal(yield* Fiber.join(long),"Ready")
 yield* Fiber.interrupt(owner);assert.equal(yield* s.awaitVisit(0,{timeout:10}),"Inactive")
})).pipe(Effect.provide(Router.memory({routes:Route.union({Home:Route.make("/")}),url:"/"})),Effect.timeout("2 seconds"))))

test("an expired, undelivered request can't occupy the bounded slot of a new live caller",async()=>{
 const {makeReceiptController}=await import("../dist/receipt.js"),{TestClock}=await import("effect/testing")
 await Effect.runPromise(Effect.scoped(Effect.gen(function*(){
  const controller=makeReceiptController(),port=yield* controller.connect(()=>1),send=command=>Effect.forkScoped(controller.refresh(command,{timeout:80}),{startImmediately:true})
  const abandoned=yield* send("old");yield* TestClock.adjust(80);assert.equal(yield* Fiber.join(abandoned),"TimedOut")
  const fresh=yield* send("new");assert.equal(yield* controller.refresh("duplicate",{timeout:80}),"Rejected")
  const queued=(yield* Stream.runHead(port.requests)).value;assert.equal(queued.command,"new");assert.ok(port.owns(queued))
  port.finish(queued,"Ready");assert.equal(yield* Fiber.join(fresh),"Ready")
 })).pipe(Effect.provide(TestClock.layer())))
})

test("a group refresh covers the shallowest selected segment once, independent of producer order",()=>Effect.runPromise(Effect.scoped(Effect.gen(function*(){
 const R=Route.union({View:Route.make("/")}),d=define(),received=yield* Queue.unbounded();let p=0,l=0
 const run=d.root("run",()=>"",()=>Effect.sync(()=>++p)),leaf=d.child(run,"leaf",()=>"",()=>Effect.sync(()=>++l))
 const main=Effect.gen(function*(){
  const section=yield* shareRefreshableSection(R,()=>leaf)
  yield* section.changes.pipe(Stream.filter(s=>s._tag==="Matched"&&s.snapshot.boundary._tag==="Ready"),Stream.runForEach(s=>Queue.offer(received,s.snapshot)),Effect.forkScoped({startImmediately:true}))
  yield* Queue.take(received)
  assert.equal(yield* section.refresh(["other","leaf","run","leaf"],{timeout:500}),"Ready");assert.deepEqual([p,l],[2,2])
  assert.equal(yield* section.refresh(["other","run","leaf","leaf"],{timeout:500}),"Ready");assert.deepEqual([p,l],[3,3])
  assert.equal(yield* section.refresh(["other","leaf","leaf"],{timeout:500}),"Ready");assert.deepEqual([p,l],[3,4])
 })
 yield* main.pipe(Effect.provide(Router.memory({routes:R,url:"/"})))
}))))

test("a woken caller can immediately await the replacement visit or the next attempt",async()=>{
 const {makeVisitWait}=await import("../dist/visit.js")
 for(const nextSequence of [0,1]){
  let sequence=0
  const wait=makeVisitWait(()=>sequence),options={timeout:"1 second"}
  await Effect.runPromise(Effect.scoped(Effect.gen(function*(){
   wait.begin(sequence,1)
   const caller=yield* Effect.forkScoped(Effect.gen(function*(){
    assert.equal(yield* wait.awaitVisit(0,options),"Abandoned")
    return yield* wait.awaitVisit(nextSequence,options)
   }),{startImmediately:true})
   sequence=nextSequence
   wait.begin(sequence,2)
   wait.end(0,1,"Failed")
   wait.end(sequence,2,"Ready")
   assert.equal(yield* Fiber.join(caller),"Ready")
  })))
 }
})
