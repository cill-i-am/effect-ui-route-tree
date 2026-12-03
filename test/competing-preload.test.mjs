import test from "node:test"
import assert from "node:assert/strict"
import {Option} from "effect"
import {competing,project,archive} from "./preload-failure-case.mts"

const check=async (fixture,healthy,owner,nextOwner,next)=>{
 const result=await competing(fixture,healthy)
 const b=`${healthy.owner}:${healthy.selection}`
 assert.deepEqual(result.before,{guards:[],failed:Option.none(),healthy:Option.some(b),seq:0})
 assert.deepEqual(result.reads,[fixture.firstKey,b,next])
 assert.deepEqual(result.guards,[next])
 assert.deepEqual(result.owners,[owner,nextOwner])
 assert.deepEqual(result.retired,[owner])
 assert.deepEqual(result.disposed.sort(),[fixture.firstKey,b].sort())
 assert.equal(result.next,next)
 assert.equal(result.boundary,"Ready")
}
test("failed and healthy project previews retire independently when another owner becomes foreground",()=>check(project,{owner:"41",selection:"2"},"41","42","42:1"))
test("holdout: competing normalized archive languages retire on shelf switch",()=>check(archive,{owner:"Été:7",selection:"ga"},"Été:7","Other:7","Other:7:en"))
test("negative: a shared owner key retains the wrong owner across navigation",async()=>{
 const result=await competing(project,{owner:"41",selection:"2"},true)
 assert.deepEqual(result.owners,["shared"])
 assert.deepEqual(result.retired,[])
 assert.ok(!result.disposed.includes("41:2"))
})
