import assert from "node:assert/strict"
import test from "node:test"
import {archive,exercise,project} from "./preload-failure-case.mts"

const ready=value=>({tag:"Ready",issue:null,value,owner:true})
const failed=issue=>({tag:"Failed",issue,value:null,owner:true})
const warm=key=>({tag:"Ready",detail:null,seqSame:true,reads:[key],guards:[]})
const joined=(key,other,owners,issue)=>({
 warm:warm(key),actualBorrower:key,beforeRelease:[key],
 first:{...failed(issue),reads:[key],guards:[key]},
 afterRetry:{receipt:"Ready",...ready(`${key}#2`),reads:[key,key],guards:[key,key]},
 other:ready(`${other}#1`),stale:"Rejected",back:ready(`${key}#3`),
 reads:[key,key,other,key],guards:[key,key,other,key],owners
})

test("primary: joined pending preview exposes its typed failure only on admitted activation; Retry and re-entry are fresh",async()=>{
 assert.deepEqual(await exercise(project,"join"),joined("41:1","42:1",["41","42","41"],"Unavailable"))
})

test("holdout: failed preload completed on the list stays invisible; a normalized language activates fresh across owner boundaries",async()=>{
 const key="Été:7:en",other="Other:7:en"
 assert.deepEqual(await exercise(archive,"complete"),{
  warm:warm(key),actualBorrower:key,beforeRelease:[key,key],
  first:{...ready(`${key}#2`),reads:[key,key],guards:[key]},
  afterRetry:{receipt:"NotIssued",...ready(`${key}#2`),reads:[key,key],guards:[key]},
  other:ready(`${other}#1`),stale:"NotIssued",back:ready(`${key}#3`),reads:[key,key,other,key],
  guards:[key,other,key],owners:["Été:7","Other:7","Été:7"]
 })
})

test("joined typed NotFound is preserved through decoded language aliases",async()=>{
 assert.deepEqual(await exercise(archive,"join"),joined("Été:7:en","Other:7:en",["Été:7","Other:7","Été:7"],"NotFound"))
})

test("negative: wrapping a failed read as a cacheable successful Exit poisons same-owner Retry",async()=>{
 const fault=await exercise(project,"cache-exit")
 assert.deepEqual(fault.warm,warm("41:1"))
 assert.deepEqual(fault.first,{...failed("Unavailable"),reads:["41:1"],guards:["41:1"]})
 assert.deepEqual(fault.afterRetry,{receipt:"Failed",...failed("Unavailable"),reads:["41:1"],guards:["41:1","41:1"]})
 assert.deepEqual(fault.reads,["41:1","42:1","41:1"])
 assert.deepEqual(fault.back,ready("41:1#2"))
})
