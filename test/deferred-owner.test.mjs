import assert from "node:assert/strict"
import test from "node:test"
import {Cause,Effect,Exit,Fiber,Queue,Scope,Stream} from "effect"
import {defer} from "effect-ui-route-tree/deferred"

const run=effect=>Effect.runPromise(Effect.scoped(effect).pipe(Effect.timeout("2 seconds")))

test("an already observing panel ends silently when its pending owner retires",()=>run(Effect.gen(function*(){
 const owner=yield* Scope.make(),panel=yield* Scope.provide(defer(Effect.never),owner)
 const updates=yield* Queue.unbounded()
 const watcher=yield* panel.changes.pipe(Stream.runForEach(s=>Queue.offer(updates,s._tag)),Effect.forkScoped({startImmediately:true}))
 assert.equal(yield* Queue.take(updates),"Initial")
 yield* Scope.close(owner,Exit.void)
 yield* Fiber.join(watcher)
 assert.deepEqual(yield* Queue.clear(updates),[])
 assert.deepEqual(yield* Stream.runCollect(panel.changes),[])
 const state=yield* panel.current,result=yield* Effect.exit(panel.await)
 assert.equal(state._tag,"Failure")
 assert.equal(Cause.hasInterruptsOnly(state.cause),true)
 assert.equal(Exit.isFailure(result)&&Cause.hasInterruptsOnly(result.cause),true)
})))

test("a late observer cannot replay the settled result of a retired panel",()=>run(Effect.gen(function*(){
 for(const read of [Effect.succeed("ready"),Effect.fail("unavailable")]){
  const owner=yield* Scope.make(),panel=yield* Scope.provide(defer(read),owner)
  const result=yield* Effect.exit(panel.await),live=yield* Stream.runCollect(panel.changes)
  assert.equal(live.at(-1)._tag,Exit.isSuccess(result)?"Success":"Failure")
  yield* Scope.close(owner,Exit.void)
  assert.deepEqual(yield* Stream.runCollect(panel.changes),[])
  assert.deepEqual(yield* Effect.exit(panel.await),result)
  assert.equal((yield* panel.current)._tag,live.at(-1)._tag)
 }
})))

test("live typed failure, self-interruption and successful shared reads still publish",()=>run(Effect.gen(function*(){
 let reads=0
 const panel=yield* defer(Effect.sync(()=>++reads))
 for(let i=0;i<2;i++){
  const observed=yield* Stream.runCollect(panel.changes)
  assert.equal(observed.at(-1)._tag,"Success")
  assert.equal(yield* panel.await,1)
 }
 assert.equal(reads,1)
 const failed=yield* defer(Effect.fail("unavailable"))
 assert.equal((yield* Stream.runCollect(failed.changes)).at(-1)._tag,"Failure")
 const interrupted=yield* defer(Effect.interrupt)
 const observed=yield* Stream.runCollect(interrupted.changes)
 assert.equal(observed.at(-1)._tag,"Failure")
 assert.equal(Cause.hasInterruptsOnly(observed.at(-1).cause),true)
})))
