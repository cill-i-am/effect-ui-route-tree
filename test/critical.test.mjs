import assert from "node:assert/strict"
import test from "node:test"
import {Deferred,Effect,Fiber,Option,Stream} from "effect"
import {TestClock} from "effect/testing"
import {data,define,resolve} from "effect-ui-route-tree"

test("independent critical reads start before either result is released; an ordered child waits for parent data",async()=>{
 await Effect.runPromise(Effect.scoped(Effect.gen(function*(){
  const first=yield* Deferred.make(),second=yield* Deferred.make(),permit=yield* Deferred.make(),ordered=yield* Deferred.make()
  const gated=(entered,value)=>Deferred.succeed(entered,undefined).pipe(Effect.andThen(Deferred.await(permit)),Effect.as(value))
  const d=define(),parent=d.root("workspace",()=>"",()=>Effect.succeed("admitted"))
  const left=d.independent(parent,"left",{deps:()=>"",load:()=>gated(first,"left")})
  const right=d.independent(left,"right",{deps:()=>"",load:()=>gated(second,"right")})
  const leaf=d.child(right,"ordered",()=>"",(_,value)=>Deferred.succeed(ordered,value).pipe(Effect.as(value)))
  const reading=yield* resolve(Stream.succeed("visit"),()=>leaf).pipe(Stream.filter(s=>s.boundary._tag==="Ready"),Stream.runHead,Effect.forkScoped({startImmediately:true}))
  yield* Deferred.await(first)
  // TestClock runs scheduled fibers to a suspension point; no wall-time threshold picks the winner.
  yield* TestClock.adjust("1 millis")
  const secondAlreadyStarted=yield* Deferred.isDone(second)
  assert.equal(yield* Deferred.isDone(ordered),false)
  yield* Deferred.succeed(permit,undefined)
  const snapshot=yield* Fiber.join(reading)
  assert.ok(secondAlreadyStarted,"independent critical reads must start before either result is released")
  assert.ok(Option.isSome(snapshot));assert.equal(data(snapshot.value,left),"left");assert.equal(data(snapshot.value,leaf),"right")
  assert.equal(yield* Deferred.await(ordered),"right")
 })).pipe(Effect.provide(TestClock.layer())))
})
