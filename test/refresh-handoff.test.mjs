import assert from "node:assert/strict"
import test from "node:test"
import {Route,Router} from "@effect/ui"
import {Deferred,Effect,Fiber,Queue,Stream} from "effect"
import {define} from "effect-ui-route-tree"
import {shareRefreshableSection} from "effect-ui-route-tree/effect-ui"
import {makeReceiptController} from "../dist/receipt.js"

const options={timeout:"750 millis"}
const run=effect=>Effect.runPromise(Effect.scoped(effect).pipe(Effect.timeout("3 seconds")))

test("primary: an obsolete receipt cannot occupy the next visit's slot",()=>run(Effect.gen(function*(){
 let sequence=1
 const controller=makeReceiptController(),port=yield* controller.connect(()=>sequence)
 const prior=yield* Effect.forkScoped(Effect.gen(function*(){
  const ended=yield* controller.refresh("old",options)
  return [ended,yield* controller.refresh("reentrant",options)]
 }),{startImmediately:true})
 sequence=2
 const next=yield* Effect.forkScoped(controller.refresh("new",options),{startImmediately:true})
 assert.deepEqual(yield* Fiber.join(prior),["Abandoned","Rejected"])
 const queued=(yield* Stream.runHead(port.requests)).value
 assert.equal(queued.command,"new")
 assert.equal(queued.seq,2)
 port.begin(2,1,queued)
 port.terminal(1,1,"Ready")
 assert.equal(next.pollUnsafe(),undefined)
 port.terminal(2,1,"Ready")
 assert.equal(yield* Fiber.join(next),"Ready")
})))

// Delay the host's route notification after native history commits. No timers,
// browser or network are needed to reproduce this window.
const scenario=(target,replaced)=>{
 const routes=Route.union({Start:Route.make("/start"),Next:Route.make("/next")})
 return run(Effect.gen(function*(){
  const native=yield* Router.Router,held=yield* Deferred.make(),release=yield* Deferred.make(),processed=yield* Deferred.make()
  const ready=yield* Queue.unbounded()
  let commandReads=0,armed=false,rootReads=0,sharedReads=0,replacementReads=0
  const router={...native,location:()=>{
   // Receipt submission, mapping and the input's current sequence check.
   if(armed&&++commandReads===3)Deferred.doneUnsafe(processed,Effect.void)
   return native.location()
  },changes:native.changes.pipe(Stream.mapEffect(location=>location.route._tag==="Next"
   ?Deferred.succeed(held,undefined).pipe(Effect.andThen(Deferred.await(release)),Effect.as(location))
   :Effect.succeed(location)))}
  const d=define(),root=d.root("root",()=>"",()=>Effect.sync(()=>++rootReads))
  const shared=d.child(root,"shared",()=>"",()=>Effect.sync(()=>++sharedReads))
  const replacement=d.child(root,"replacement",()=>"",()=>Effect.sync(()=>++replacementReads))
  const outgoing=d.child(shared,"outgoing",()=>"",()=>Effect.void)
  const incoming=d.child(replaced?replacement:shared,"incoming",()=>"",()=>Effect.void)
  yield* Effect.gen(function*(){
   const section=yield* shareRefreshableSection(routes,r=>r._tag==="Start"?outgoing:incoming)
   yield* section.changes.pipe(Stream.filter(e=>e._tag==="Matched"&&e.snapshot.boundary._tag==="Ready"),
    Stream.runForEach(e=>Queue.offer(ready,e.snapshot.location._tag)),Effect.forkScoped({startImmediately:true}))
   assert.equal(yield* Queue.take(ready),"Start")
   yield* native.navigate("/next")
   yield* Deferred.await(held)
   armed=true
   const refresh=yield* Effect.forkScoped(section.refresh(target,options),{startImmediately:true})
   yield* Deferred.await(processed)
   armed=false
   yield* Deferred.succeed(release,undefined)
   assert.equal(yield* Queue.take(ready),"Next")
   const expected=replaced&&target==="shared"?"Rejected":"Ready"
   assert.equal(yield* Fiber.join(refresh),expected)
   assert.equal(rootReads,target==="root"?2:1)
   assert.equal(sharedReads,replaced?1:2)
   assert.equal(replacementReads,replaced?1:0)
  }).pipe(Effect.provideService(Router.Router,router))
 }).pipe(Effect.provide(Router.memory({routes,url:"/start"}))))
}

test("primary: an acknowledged refresh follows a retained parent into the committed visit",()=>scenario("shared",false))
test("holdout: an ancestor refresh also joins the committed visit",()=>scenario("root",false))
test("negative: an outgoing-only target does not invalidate an unrelated replacement",()=>scenario("shared",true))
