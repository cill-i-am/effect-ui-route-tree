import assert from "node:assert/strict"
import test from "node:test"
import {archive,exercise,project} from "./save-search-case.mts"

const feedback={feedback:false,draft:"new draft",status:"editing"}
const matched=(owner,oldKey,newKey)=>({origin:oldKey,writes:[oldKey],owners:[owner],
 beforeAck:{visible:"original",reads:oldKey===newKey?[oldKey]:[oldKey,newKey]},
 afterAck:{key:newKey,visible:oldKey===newKey?"saved":"original",reads:oldKey===newKey?[oldKey,oldKey]:[oldKey,newKey],
  receipt:oldKey===newKey?"Ready":"Skipped",...feedback},
 back:{key:oldKey,visible:"saved",reads:oldKey===newKey?[oldKey,oldKey]:[oldKey,newKey,oldKey]}
})

test("primary: same-data-key presentation navigation accepts the saved record refresh but not old feedback",async()=>{
 assert.deepEqual(await exercise(project,"presentation"),matched("41","41:1","41:1"))
})
test("holdout: same pathname with a different decoded language skips the stale resource's acknowledgement",async()=>{
 assert.deepEqual(await exercise(archive,"resource"),matched("Été:7","Été:7:en","Été:7:ga"))
})
test("an edition selection changes resource identity even when the owner and pathname do not change",async()=>{
 assert.deepEqual(await exercise(project,"resource"),matched("41","41:1","41:2"))
})
test("negative: a visit-only check leaves the current same-key record stale; unconditional refresh reads the wrong key",async()=>{
 const stale=await exercise(project,"presentation","same-visit")
 assert.equal(stale.afterAck.visible,"original")
 assert.equal(stale.afterAck.receipt,"Skipped")
 assert.deepEqual(stale.afterAck.reads,["41:1"])
 assert.equal(stale.back.visible,"original")
 const wrong=await exercise(archive,"resource","unconditional")
 assert.equal(wrong.afterAck.key,"Été:7:ga")
 assert.deepEqual(wrong.afterAck.reads,["Été:7:en","Été:7:ga","Été:7:ga"])
 assert.equal(wrong.afterAck.visible,"original")
 assert.deepEqual(wrong.back.reads,["Été:7:en","Été:7:ga","Été:7:ga","Été:7:en"])
})
