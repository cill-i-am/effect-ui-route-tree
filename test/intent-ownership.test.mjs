import assert from "node:assert/strict"
import test from "node:test"
import {Deferred,Effect,Exit,Fiber} from "effect"
import {makePublicRead} from "effect-ui-route-tree/intent"

const run=effect=>Effect.runPromise(Effect.scoped(effect).pipe(Effect.timeout("3 seconds")))

test("primary: LRU eviction does not duplicate a pending public lookup",()=>run(Effect.gen(function*(){
 const begun=yield* Deferred.make(),complete=yield* Deferred.make(),starts=[]
 let flight=0
 const cache=yield* makePublicRead(key=>Effect.gen(function*(){
  starts.push(key)
  if(key==="a"){
   const id=++flight
   yield* Deferred.succeed(begun,undefined)
   yield* Deferred.await(complete)
   return `a:${id}`
  }
  return `${key}:ready`
 }),{capacity:1,freshFor:"1 minute"})
 const first=yield* Effect.forkScoped(cache.read("a"),{startImmediately:true})
 yield* Deferred.await(begun)
 assert.equal(yield* cache.read("b"),"b:ready")
 const foreground=yield* Effect.forkScoped(cache.read("a"),{startImmediately:true})
 yield* Deferred.succeed(complete,undefined)
 assert.equal(yield* Fiber.join(first),"a:1")
 assert.equal(yield* Fiber.join(foreground),"a:1")
 assert.equal(yield* cache.read("a"),"a:1")
 assert.deepEqual(starts,["a","b"])
})))

test("primary: an evicted failed preview cannot poison the resumed foreground read",()=>run(Effect.gen(function*(){
 const began=yield* Deferred.make(),failPreview=yield* Deferred.make(),starts=[]
 let available=false
 const cache=yield* makePublicRead(key=>Effect.gen(function*(){
  starts.push(key)
  if(key==="a"&&!available){
   yield* Deferred.succeed(began,undefined)
   yield* Deferred.await(failPreview)
   return yield* Effect.fail("temporarily unavailable")
  }
  return `${key}:ready`
 }),{capacity:1,freshFor:"1 minute"})
 const preview=yield* Effect.forkScoped(cache.warm("a").pipe(
  Effect.andThen(Effect.sync(()=>{available=true})),Effect.andThen(cache.read("a"))
 ),{startImmediately:true})
 yield* Deferred.await(began)
 assert.equal(yield* cache.read("b"),"b:ready")
 const existing=yield* Effect.forkScoped(Effect.exit(cache.read("a")),{startImmediately:true})
 yield* Deferred.succeed(failPreview,undefined)
 assert.deepEqual(yield* Fiber.join(existing),Exit.fail("temporarily unavailable"))
 assert.equal(yield* Fiber.join(preview),"a:ready")
 assert.equal(yield* cache.read("a"),"a:ready")
 assert.deepEqual(starts,["a","b","a"])
})))

test("holdout: an abandoned failing lookup cannot evict its successful replacement",()=>run(Effect.gen(function*(){
 const began=yield* Deferred.make(),completeOld=yield* Deferred.make()
 let attempts=0
 const cache=yield* makePublicRead(()=>Effect.suspend(()=>{
  if(++attempts>1)return Effect.succeed("fresh")
  return Deferred.succeed(began,undefined).pipe(Effect.andThen(Deferred.await(completeOld)),
   Effect.andThen(Effect.fail("retired response")),Effect.uninterruptible)
 }),{capacity:1,freshFor:"1 minute"})
 const old=yield* Effect.forkScoped(cache.read("a"),{startImmediately:true})
 yield* Deferred.await(began)
 const canceled=yield* Effect.forkScoped(Fiber.interrupt(old),{startImmediately:true})
 const next=yield* Effect.forkScoped(cache.read("a"),{startImmediately:true})
 const startsBeforeOldSettled=attempts
 yield* Deferred.succeed(completeOld,undefined)
 assert.equal(startsBeforeOldSettled,2)
 assert.equal(yield* Fiber.join(next),"fresh")
 yield* Fiber.join(canceled)
 assert.equal(yield* cache.read("a"),"fresh")
 assert.equal(attempts,2)
})))

test("negative: failure eviction is per key, not a global cache clear",()=>run(Effect.gen(function*(){
 let attempts=0,bReads=0
 const cache=yield* makePublicRead(key=>Effect.suspend(()=>key==="a"
  ?++attempts===1?Effect.fail("unavailable"):Effect.succeed("recovered")
  :Effect.succeed(`b:${++bReads}`)),{capacity:2,freshFor:"1 minute"})
 assert.equal(yield* cache.read("b"),"b:1")
 assert.deepEqual(yield* Effect.exit(cache.read("a")),Exit.fail("unavailable"))
 assert.equal(yield* cache.read("a"),"recovered")
 assert.equal(yield* cache.read("b"),"b:1")
 assert.deepEqual([attempts,bReads],[2,1])
})))
