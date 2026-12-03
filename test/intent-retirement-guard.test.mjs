import assert from "node:assert/strict"
import test from "node:test"
import {Deferred,Effect,Exit,Fiber,Scope} from "effect"
import {makePublicRead} from "effect-ui-route-tree/intent"

const run=work=>Effect.runPromise(Effect.scoped(work).pipe(Effect.timeout("3 seconds")))
const drain=Effect.gen(function*(){for(let i=0;i<20;i++)yield* Effect.yieldNow})

test("an expired key starts a fresh generation even while the old value is releasing",()=>run(Effect.gen(function*(){
 const broken=yield* Deferred.make(),permit=yield* Deferred.make(),fresh=yield* Deferred.make()
 const stops=[];let calls=0
 const cache=yield* makePublicRead(key=>Effect.gen(function*(){
  const generation=++calls
  yield* Effect.addFinalizer(()=>Effect.gen(function*(){
   if(generation===1){yield* Deferred.succeed(broken,undefined);yield* Deferred.await(permit)}
   stops.push(generation)
  }))
  if(generation===2)yield* Deferred.succeed(fresh,undefined)
  return `${key}:${generation}`
 }))
 assert.equal(yield* cache.read("same"),"same:1")
 const newer=yield* cache.read("same").pipe(Effect.forkScoped({startImmediately:true}))
 yield* Deferred.await(broken);yield* drain
 const freshWhileOldReleases=yield* Deferred.isDone(fresh)
 yield* Deferred.succeed(permit,undefined)
 assert.equal(yield* Fiber.join(newer),"same:2")
 assert.equal(freshWhileOldReleases,true)
 assert.deepEqual(stops,[1])
})))

test("closing the cache owner joins an evicted value's already-running cleanup exactly once",()=>run(Effect.gen(function*(){
 const owner=yield* Scope.make(),started=yield* Deferred.make(),permit=yield* Deferred.make(),closed=yield* Deferred.make()
 const stopped=[]
 const cache=yield* makePublicRead(key=>Effect.gen(function*(){
  yield* Effect.addFinalizer(()=>Effect.gen(function*(){
   if(key==="old"){yield* Deferred.succeed(started,undefined);yield* Deferred.await(permit)}
   stopped.push(key)
  }))
  return key
 }),{capacity:1,freshFor:"1 minute"}).pipe(Scope.provide(owner))
 assert.equal(yield* cache.read("old"),"old")
 const next=yield* cache.read("new").pipe(Effect.forkScoped({startImmediately:true}))
 yield* Deferred.await(started);yield* drain
 const closing=yield* Scope.close(owner,Exit.void).pipe(Effect.andThen(Deferred.succeed(closed,undefined)),Effect.forkScoped({startImmediately:true}))
 yield* drain
 const ownerClosedEarly=yield* Deferred.isDone(closed)
 yield* Deferred.succeed(permit,undefined)
 yield* Fiber.join(closing);yield* Fiber.await(next)
 assert.equal(ownerClosedEarly,false)
 assert.equal(stopped.filter(key=>key==="old").length,1)
 assert.ok(stopped.includes("new"))
})))
