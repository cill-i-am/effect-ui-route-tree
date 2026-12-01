import assert from "node:assert/strict"
import test from "node:test"
import {Effect,Queue,Stream} from "effect"
import {define,resolve,unavailable} from "../dist/index.js"

function registered(scope) {
  const state=scope.state
  if(state._tag!=="Open")return 0
  return state.finalizer===undefined ? state.finalizers.size : 1
}

test("a retained middle frame drains its dependent workers after every abandoned grandchild",async()=>{
  const live=new Set(), borrowedAfterClose=[], counts={open:0,close:0}
  const held=[], terminals=[], scopes=[]
  const acquire=(name,parent)=>Effect.acquireRelease(Effect.sync(()=>{
    const handle={name}
    live.add(handle);counts.open++
    return handle
  }),handle=>Effect.sync(()=>{
    if(parent&&!live.has(parent))borrowedAfterClose.push(handle.name)
    assert.ok(live.delete(handle))
    counts.close++
  }))
  await Effect.runPromise(Effect.scoped(Effect.gen(function*(){
    const requests=yield* Queue.unbounded(), snapshots=yield* Queue.unbounded(), started=yield* Queue.unbounded()
    const tree=define()
    const root=tree.root("workspace",r=>r.owner,r=>Effect.gen(function*(){
      const handle=yield* acquire(r.owner)
      if(r.owner==="B")return yield* Effect.fail(unavailable("Unavailable"))
      return handle
    }))
    const mid=tree.fromDeps(root,"edition",{deps:()=>1,load:(_,parent)=>Effect.gen(function*(){
      const handle=yield* acquire("edition",parent)
      scopes.push(yield* Effect.scope)
      return handle
    })})
    const leaf=tree.fromDeps(mid,"document",{deps:r=>r.id,load:(id,parent)=>Effect.gen(function*(){
      yield* acquire(id,parent)
      if(id.startsWith("held")){
        const gate=Promise.withResolvers()
        held.push(gate)
        yield* Queue.offer(started,id)
        yield* Effect.promise(()=>gate.promise)
      }
      return id
    })})
    yield* resolve(Stream.fromQueue(requests),()=>leaf).pipe(
      Stream.filter(s=>s.boundary._tag!=="Pending"),
      Stream.runForEach(s=>Effect.sync(()=>terminals.push(s.location.id)).pipe(Effect.andThen(Queue.offer(snapshots,s)))),
      Effect.forkScoped)
    const visit=(owner,id)=>Queue.offer(requests,{owner,id})
    const settled=(owner,id,tag)=>Effect.gen(function*(){
      yield* visit(owner,id)
      const s=yield* Queue.take(snapshots)
      assert.deepEqual([s.location,s.boundary._tag],[{owner,id},tag])
    })
    yield* settled("A","initial","Ready")
    const middleScope=scopes[0]
    assert.equal(registered(middleScope),1)
    for(let i=0;i<12;i++){
      yield* visit("A","held"+i)
      assert.equal(yield* Queue.take(started),"held"+i)
      assert.ok(registered(middleScope)<=2)
      yield* settled("A","kept"+i,"Ready")
      assert.equal(registered(middleScope),1)
      assert.equal(live.size,3)
    }
    yield* settled("B","unavailable","Failed")
    assert.equal(live.size,0)
    assert.equal(middleScope.state._tag,"Closed")
    yield* settled("A","back","Ready")
    for(const gate of held)gate.resolve()
    yield* Effect.promise(()=>Promise.all(held.map(g=>g.promise)))
    yield* settled("A","after-delivery","Ready")
  })).pipe(Effect.timeout("4 seconds")))
  assert.deepEqual(borrowedAfterClose,[])
  assert.equal(held.length,12)
  assert.equal(scopes.length,2)
  assert.ok(scopes.every(s=>s.state._tag==="Closed"))
  assert.deepEqual(counts,{open:32,close:32})
  assert.equal(live.size,0)
  assert.equal(terminals.length,16)
  assert.ok(terminals.every(id=>!id.startsWith("held")))
})
