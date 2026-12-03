import assert from "node:assert/strict"
import test from "node:test"
import {archive,exercise,project} from "./search-request-case.mts"

const expectedRequest=(fixture,owners,url)=>({
 initial:`${fixture.initialKey}#1`,
 sameKey:{starts:[fixture.initialKey,fixture.heldKey],cancels:[],result:`${fixture.heldKey}#1`,panel:"full"},
 starts:[fixture.initialKey,fixture.heldKey,fixture.departKey,fixture.heldKey],
 cancels:[fixture.departKey],owners,restored:`${fixture.heldKey}#2`,url
})

test("primary: a typed presentation patch leaves the pending decoded data request alive",async()=>{
 const result=await exercise(project,"request")
 assert.deepEqual(result,expectedRequest(project,["41"],"/projects/41/report?edition=2&panel=full"))
})

test("holdout: an independent composite owner and case-normalized language retain the pending request",async()=>{
 const result=await exercise(archive,"request")
 assert.deepEqual(result,expectedRequest(archive,["Été:7","Other:7","Été:7"],
  "/archive/%C3%89t%C3%A9/7/events?lang=GA&panel=full"))
})

test("negative: awaiting the physical read in the uncommitted frame or keying by presentation duplicates it",async()=>{
 for(const mode of ["direct","view-in-key"]){
  const result=await exercise(project,mode)
  assert.notDeepEqual(result.sameKey,expectedRequest(project,["41"],result.url).sameKey)
  assert.deepEqual(result.sameKey,{starts:["41:1","41:2","41:2"],cancels:["41:2"],result:"41:2#2",panel:"full"})
  assert.deepEqual(result.starts,["41:1","41:2","41:2","41:3","41:2"])
  assert.deepEqual(result.cancels,["41:2","41:3"])
  assert.equal(result.restored,"41:2#3")
 }
})
