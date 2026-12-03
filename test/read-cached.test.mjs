import assert from "node:assert/strict"
import test from "node:test"
import {Effect,Exit,Option} from "effect"
import {makePublicRead} from "effect-ui-route-tree/intent"
import {primary,holdout} from "./read-cached-case.mts"

test("cached public inspection skips missing, pending and expired values without starting work",{timeout:5000},async()=>{
 const result=await primary()
 assert.deepEqual(result,{missing:{cached:null},pending:{cached:null},settled:{cached:"public:41:1"},expired:{cached:null},beforeSelected:[41],selected:"public:41:2",negative:{cached:"public:99:3"},reads:[41,41,99]})
})

test("holdout: cached inspection preserves decoded keys, capacity eviction and the closed-owner boundary",async()=>{
 assert.deepEqual(await holdout(),{canonical:{cached:"Été:ga"},distinct:{cached:null},evicted:{cached:null},retained:{cached:"Été:en"},late:"Failure",reads:["Été:ga","Été:en"]})
})

test("typed failure is not retained and a successful void is not mistaken for a missing value",()=>Effect.runPromise(Effect.scoped(Effect.gen(function*(){
 const calls=[]
 const cache=yield* makePublicRead(key=>Effect.suspend(()=>{calls.push(key);return key==="bad"?Effect.fail("unavailable"):Effect.void}),{freshFor:"1 minute"})
 assert.deepEqual(yield* Effect.exit(cache.read("bad")),Exit.fail("unavailable"))
 assert.ok(Option.isNone(yield* cache.readCached("bad")))
 assert.deepEqual(calls,["bad"])
 yield* cache.warm("void")
 assert.deepEqual(yield* cache.readCached("void"),Option.some(undefined))
 assert.deepEqual(calls,["bad","void"])
}))))
