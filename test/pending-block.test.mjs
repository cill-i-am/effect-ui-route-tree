import assert from "node:assert/strict"
import test from "node:test"
import {crossPath,samePage} from "./pending-block-case.mts"

test("while a save is pending, second navigation and cross-path history attempts leave the editor intact",async()=>{
 const result=await crossPath()
 assert.deepEqual(result,{first:"blocked",second:"blocked",back:"blocked",forward:"blocked",index:1,
  afterPhysicalBack:[1,3],afterPhysicalForward:[1,3],from:3,kept:["edit"],result:"Stale",attempts:0,href:"/edit/41",blocked:true})
})

test("holdout: same-path history can change an editor's decoded search while blocked; a late save cannot resume its old proposal",async()=>{
 const result=await samePage()
 assert.deepEqual(result,{commandBack:"blocked",from:3,newSeq:4,returnSeq:5,reads:[2,1,2],releases:[2,1],
  result:"Stale",attempts:0,href:"/projects/41/edit?edition=2",blocked:true})
})

test("negative: dropping the edit revision and visit check resumes an obsolete proposal",async()=>{
 const result=await crossPath(true)
 assert.deepEqual([result.result,result.attempts,result.href,result.blocked],["navigated",1,"/review/41",false])
})
