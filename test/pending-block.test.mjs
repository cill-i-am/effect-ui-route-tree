import assert from "node:assert/strict"
import test from "node:test"
import {crossPath,samePage,pathIdentity,leaveBack} from "./pending-block-case.mts"

const leaveExpected = (first,second) => ({
 from:1,outcome:"navigated",committed:2,entries:[first,second,"/"],back:"navigated",
 final:second,finalSeq:3,pops:[[second,3]]
})
test("app-owned Back after a push completes preserves typed search history",async()=>{
 assert.deepEqual(await leaveBack(),leaveExpected("/edit?page=1","/edit?page=2"))
})
test("holdout: deferred Back restores the Unicode nested route",async()=>{
 assert.deepEqual(await leaveBack(true),leaveExpected("/folders/%E6%9D%B1%E4%BA%AC/items/a","/folders/%E6%9D%B1%E4%BA%AC/items/b"))
})
test("negative: direct history traversal in onLeave loses the intermediate entry",async()=>{
 const actual = await leaveBack(false,true)
 assert.notDeepEqual(actual,leaveExpected("/edit?page=1","/edit?page=2"))
 assert.deepEqual(actual,{from:1,outcome:"navigated",committed:2,entries:["/edit?page=1","/"],back:undefined,final:"/",finalSeq:2,pops:[["/edit?page=1",2]]})
})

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

const pathnameExpected=(id,first,second)=>({blockedPush:"blocked",blockedBack:2,patch:"navigated",patchIndex:3,presentationBack:2,
 beforeConfirmation:[`${id}:${second}`],result:"Stale",stillBlocked:true,singleOwnerBack:2,reads:[`${id}:${second}`,`${id}:${first}`],owners:[id],index:1,depth:4})

test("pathname-owned record identity blocks native Back until both dirty scopes release",async()=>{
 assert.deepEqual(await pathIdentity(),pathnameExpected("7",1,2))
})

test("holdout: nested shelf identity blocks Back while presentation history remains available",async()=>{
 assert.deepEqual(await pathIdentity(true),pathnameExpected("west","ga","en"))
})

test("negative: stale confirmation without the visit check releases both dirty owners",async()=>{
 assert.deepEqual(await pathIdentity(false,true),{...pathnameExpected("7",1,2),result:"navigated",stillBlocked:false,singleOwnerBack:null})
})
