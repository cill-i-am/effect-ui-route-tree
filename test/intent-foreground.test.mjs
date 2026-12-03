import assert from "node:assert/strict"
import test from "node:test"
import {Route,Router} from "@effect/ui"
import {Deferred,Effect,Exit,Fiber,Queue,Schema,Scope,Stream} from "effect"
import {define,data} from "effect-ui-route-tree"
import {shareSection} from "effect-ui-route-tree/effect-ui"
import {listenPublicIntent,makePublicRead} from "effect-ui-route-tree/intent"

const scenario=(routes,initial,target,selectKey,retiredKey,otherKey,foregroundKey)=>Effect.runPromise(Effect.scoped(Effect.gen(function*(){
 const router=yield* Router.Router,events=yield* Queue.unbounded(),cleanupStarted=yield* Deferred.make(),permitCleanup=yield* Deferred.make(),foregroundStarted=yield* Deferred.make()
 const starts=[],stops=[],guards=[]
 const d=define(),owner=d.root("owner",()=>"owner",()=>makePublicRead(key=>Effect.gen(function*(){
  starts.push(key)
  yield* Effect.addFinalizer(()=>Effect.gen(function*(){
   if(key===retiredKey){yield* Deferred.succeed(cleanupStarted,undefined);yield* Deferred.await(permitCleanup)}
   stops.push(key)
  }))
  if(key===foregroundKey)yield* Deferred.succeed(foregroundStarted,undefined)
  return `public:${key}`
 }),{capacity:2,freshFor:"1 minute"}))
 const detail=d.child(owner,"detail",r=>selectKey(r),(r,cache)=>cache.read(selectKey(r)),{beforeLoad:r=>Effect.sync(()=>guards.push(selectKey(r)))})
 const section=yield* shareSection(routes,r=>r._tag==="Detail"?detail:owner)
 yield* section.changes.pipe(Stream.filter(e=>e._tag==="Matched"&&e.snapshot.boundary._tag==="Ready"),
  Stream.runForEach(e=>Queue.offer(events,e.snapshot)),Effect.forkScoped({startImmediately:true}))
 const list=yield* Queue.take(events),cache=data(list,owner),first=new EventTarget(),second=new EventTarget()
 assert.ok(cache)
 const firstDone=yield* Deferred.make(),secondDone=yield* Deferred.make()
 yield* listenPublicIntent(first,cache.warm(retiredKey).pipe(Effect.andThen(Deferred.succeed(firstDone,undefined)),Effect.asVoid))
 yield* listenPublicIntent(second,cache.warm(otherKey).pipe(Effect.andThen(Deferred.succeed(secondDone,undefined)),Effect.asVoid))
 const press=link=>link.dispatchEvent(Object.assign(new Event("pointerdown"),{pointerType:"touch",isPrimary:true}))
 press(first);yield* Deferred.await(firstDone)
 press(second);yield* Deferred.await(secondDone)
 assert.deepEqual(starts,[retiredKey,otherKey]);assert.deepEqual(guards,[])
 yield* router.navigate(target)
 yield* Deferred.await(cleanupStarted)
 for(let i=0;i<20;i++)yield* Effect.yieldNow
 const foregroundBeforeCleanup=yield* Deferred.isDone(foregroundStarted)
 // Always let the artificially slow disposer finish, including on the failing baseline.
 yield* Deferred.succeed(permitCleanup,undefined)
 const detailSnapshot=yield* Queue.take(events)
 assert.equal(data(detailSnapshot,detail),`public:${foregroundKey}`)
 assert.deepEqual(guards,[foregroundKey]);assert.deepEqual(starts,[retiredKey,otherKey,foregroundKey])
 return foregroundBeforeCleanup
})).pipe(Effect.provide(Router.memory({routes,url:initial})),Effect.timeout("5 seconds")))

test("a slow completed catalog preview's eviction cannot delay native navigation to a different record",async()=>{
 const routes=Route.union({List:Route.make("/catalog"),Detail:Route.make("/catalog/:record",{params:{record:Schema.String}})})
 const ready=await scenario(routes,"/catalog","/catalog/current",r=>r.params.record,"previous","neighbor","current")
 assert.equal(ready,true,"the current record must start before unrelated speculative disposal completes")
})

test("a warm archive with decoded search should start the current edition without waiting for obsolete locale cleanup",async()=>{
 const routes=Route.union({List:Route.make("/archive/:shelf",{params:{shelf:Schema.String}}),Detail:Route.make("/archive/:shelf/events",{params:{shelf:Schema.String},search:{edition:Schema.Int}})})
 const ready=await scenario(routes,"/archive/poetry","/archive/poetry/events?edition=7",r=>`${r.params.shelf}:${r.search.edition}`,"poetry:1","poetry:2","poetry:7")
 assert.equal(ready,true)
})

test("negative: a foreground cache join must survive retirement of its speculative link, while other pending link work cancels",()=>Effect.runPromise(Effect.scoped(Effect.gen(function*(){
 const ready=yield* Queue.unbounded(),finish=yield* Deferred.make(),starts=[],stops=[]
 const cache=yield* makePublicRead(key=>Effect.gen(function*(){
  starts.push(key);yield* Effect.addFinalizer(()=>Effect.sync(()=>stops.push(key)))
  yield* Queue.offer(ready,key);yield* Deferred.await(finish);return key
 }),{capacity:1})
 const a=yield* Scope.make(),b=yield* Scope.make(),linkA=new EventTarget(),linkB=new EventTarget()
 yield* listenPublicIntent(linkA,cache.warm("a"),{delay:0}).pipe(Scope.provide(a))
 yield* listenPublicIntent(linkB,cache.warm("b"),{delay:0}).pipe(Scope.provide(b))
 const press=link=>link.dispatchEvent(Object.assign(new Event("pointerdown"),{pointerType:"touch",isPrimary:true}))
 press(linkA);assert.equal(yield* Queue.take(ready),"a")
 press(linkB);assert.equal(yield* Queue.take(ready),"b")
 const foreground=yield* cache.read("a").pipe(Effect.forkScoped({startImmediately:true}))
 yield* Scope.close(a,Exit.void);yield* Scope.close(b,Exit.void)
 assert.deepEqual(stops,["b"])
 yield* Deferred.succeed(finish,undefined)
 assert.equal(yield* Fiber.join(foreground),"a")
 assert.deepEqual(starts,["a","b"])
})).pipe(Effect.timeout("3 seconds"))))
