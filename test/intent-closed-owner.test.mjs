import assert from "node:assert/strict"
import test from "node:test"
import {Cause,Deferred,Effect,Exit,Fiber,Scope} from "effect"
import {makePublicRead} from "effect-ui-route-tree/intent"

const run=work=>Effect.runPromise(Effect.scoped(work).pipe(Effect.timeout("3 seconds")))
const interrupted=exit=>Exit.isFailure(exit)&&Cause.hasInterruptsOnly(exit.cause)

test("a retiring catalog cannot replay a released current record while an evicted preview drains",()=>run(Effect.gen(function*(){
 const owner=yield* Scope.make(),previewClosing=yield* Deferred.make(),permit=yield* Deferred.make(),currentReleased=yield* Deferred.make(),closed=yield* Deferred.make()
 const reads=[],releases=[]
 const cache=yield* makePublicRead(key=>Effect.gen(function*(){
  reads.push(key)
  const record={key,open:true}
  yield* Effect.addFinalizer(()=>Effect.gen(function*(){
   if(key==="preview"){yield* Deferred.succeed(previewClosing,undefined);yield* Deferred.await(permit)}
   record.open=false;releases.push(key)
   if(key==="current")yield* Deferred.succeed(currentReleased,undefined)
  }))
  return record
 }),{capacity:1,freshFor:"1 minute"}).pipe(Scope.provide(owner))
 yield* cache.warm("preview")
 const current=yield* cache.read("current")
 assert.equal(current.open,true)
 yield* Deferred.await(previewClosing)
 const closing=yield* Scope.close(owner,Exit.void).pipe(Effect.andThen(Deferred.succeed(closed,undefined)),Effect.forkScoped({startImmediately:true}))
 yield* Deferred.await(currentReleased)
 const alreadyClosed=yield* Deferred.isDone(closed)
 const late=yield* Effect.exit(cache.read("current"))
 const lateWarm=yield* Effect.exit(cache.warm("current"))
 yield* Deferred.succeed(permit,undefined)
 yield* Fiber.join(closing)
 assert.equal(alreadyClosed,false)
 assert.equal(current.open,false)
 assert.deepEqual(reads,["preview","current"])
 assert.deepEqual(releases.sort(),["current","preview"])
 assert.equal(interrupted(late),true,"a disposed retained frame cannot be replayed")
 assert.equal(interrupted(lateWarm),true,"warming a closed owner must be interrupted")
})))

test("a prepared archive read cannot run while its owner is closed but an unrelated host finalizer is waiting",()=>run(Effect.gen(function*(){
 const owner=yield* Scope.make(),hostClosing=yield* Deferred.make(),permit=yield* Deferred.make()
 let reads=0,releases=0
 const cache=yield* makePublicRead(key=>Effect.acquireRelease(Effect.sync(()=>({key,version:++reads})),()=>Effect.sync(()=>{releases++})),{freshFor:"1 minute"}).pipe(Scope.provide(owner))
 const value=yield* cache.read("shelf:Été:edition:7")
 const prepared=cache.read("shelf:Été:edition:7"),preparedWarm=cache.warm("shelf:Été:edition:7")
 yield* Scope.addFinalizer(owner,Deferred.succeed(hostClosing,undefined).pipe(Effect.andThen(Deferred.await(permit))))
 const closing=yield* Scope.close(owner,Exit.void).pipe(Effect.forkScoped({startImmediately:true}))
 yield* Deferred.await(hostClosing)
 const late=yield* Effect.exit(prepared),lateWarm=yield* Effect.exit(preparedWarm)
 yield* Deferred.succeed(permit,undefined)
 yield* Fiber.join(closing)
 assert.deepEqual(value,{key:"shelf:Été:edition:7",version:1})
 assert.deepEqual([reads,releases],[1,1])
 assert.equal(interrupted(late),true)
 assert.equal(interrupted(lateWarm),true)
})))

test("an admitted lookup finishing during shutdown cannot deliver a successful result after its owner closes",()=>run(Effect.gen(function*(){
 const owner=yield* Scope.make(),lookupStarted=yield* Deferred.make(),permitLookup=yield* Deferred.make(),hostClosing=yield* Deferred.make(),permitHost=yield* Deferred.make()
 let releases=0
 const cache=yield* makePublicRead(key=>Effect.gen(function*(){
  yield* Effect.addFinalizer(()=>Effect.sync(()=>{releases++}))
  yield* Deferred.succeed(lookupStarted,undefined)
  yield* Deferred.await(permitLookup)
  return key
 })).pipe(Scope.provide(owner))
 const reader=yield* cache.read("article").pipe(Effect.forkScoped({startImmediately:true}))
 yield* Deferred.await(lookupStarted)
 yield* Scope.addFinalizer(owner,Deferred.succeed(hostClosing,undefined).pipe(Effect.andThen(Deferred.await(permitHost))))
 const closing=yield* Scope.close(owner,Exit.void).pipe(Effect.forkScoped({startImmediately:true}))
 yield* Deferred.await(hostClosing)
 yield* Deferred.succeed(permitLookup,undefined)
 const result=yield* Fiber.await(reader)
 yield* Deferred.succeed(permitHost,undefined)
 yield* Fiber.join(closing)
 assert.equal(releases,1)
 assert.equal(interrupted(result),true)
})))

test("negative: a live cache still returns a retained value while its obsolete preview is draining",()=>run(Effect.gen(function*(){
 const owner=yield* Scope.make(),oldClosing=yield* Deferred.make(),permit=yield* Deferred.make(),reads=[],releases=[]
 const cache=yield* makePublicRead(key=>Effect.acquireRelease(Effect.sync(()=>{reads.push(key);return {key}}),()=>Effect.gen(function*(){
  if(key==="old"){yield* Deferred.succeed(oldClosing,undefined);yield* Deferred.await(permit)}
  releases.push(key)
 })),{capacity:1,freshFor:"1 minute"}).pipe(Scope.provide(owner))
 yield* cache.warm("old")
 const current=yield* cache.read("new")
 yield* Deferred.await(oldClosing)
 assert.equal(yield* cache.read("new"),current)
 assert.ok(Exit.isSuccess(yield* Effect.exit(cache.warm("new"))))
 assert.deepEqual(reads,["old","new"])
 assert.deepEqual(releases,[])
 yield* Deferred.succeed(permit,undefined)
 yield* Scope.close(owner,Exit.void)
 assert.deepEqual(releases.sort(),["new","old"])
})))
