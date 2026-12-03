import assert from "node:assert/strict"
import test from "node:test"
import {Route,Router} from "@effect/ui"
import {Deferred,Effect,Queue,Schema,Stream} from "effect"
import {define} from "effect-ui-route-tree"
import {observe,redirectTo,shareRefreshableSection} from "effect-ui-route-tree/effect-ui"

const routes=()=>Route.union({
 Step:Route.make("/step/:n",{params:{n:Schema.Int}}),Chosen:Route.make("/chosen"),Final:Route.make("/final")
})
const run=(r,body)=>Effect.runPromise(Effect.scoped(body).pipe(Effect.provide(Router.memory({routes:r,url:"/step/1"})),Effect.timeout("3 seconds")))

function competingNavigation(action){
 const r=routes(),stepTo=n=>r.Step({params:{n}}),chosen=r.Chosen(),final=r.Final()
 // Isolate both parts of the provenance check: a push to the intended URL,
 // or a replacement to a different URL, after seven committed replacements.
 const heldTarget=action==="push"?chosen:stepTo(9)
 return run(r,Effect.gen(function*(){
  const native=yield* Router.Router,started=yield* Deferred.make(),retired=yield* Deferred.make(),events=yield* Queue.unbounded()
  const attempted=[],d=define()
  const step=d.root("step",page=>String(page.params.n),page=>Effect.suspend(()=>{
   attempted.push(`step:${page.params.n}`)
   return Effect.fail(redirectTo(r,page.params.n===8?heldTarget:stepTo(page.params.n+1)))
  }))
  const selected=d.root("chosen",()=>"chosen",()=>Effect.suspend(()=>{
   attempted.push("chosen");return Effect.fail(redirectTo(r,final))
  }))
  const done=d.root("final",()=>"final",()=>Effect.sync(()=>attempted.push("final")))
  const router={...native,navigate:(href,options)=>href===r.print(heldTarget)&&options?.replace===true
   ?Deferred.succeed(started,undefined).pipe(Effect.andThen(Effect.never),Effect.ensuring(Deferred.succeed(retired,undefined)))
   :native.navigate(href,options)}
  yield* Effect.gen(function*(){
   const section=yield* shareRefreshableSection(r,page=>page._tag==="Step"?step:page._tag==="Chosen"?selected:done)
   yield* section.changes.pipe(Stream.filter(e=>e._tag==="Matched"&&e.snapshot.boundary._tag!=="Pending"),
    Stream.runForEach(e=>Queue.offer(events,e.snapshot)),Effect.forkScoped({startImmediately:true}))
   yield* Deferred.await(started)
   assert.equal(native.location().seq,7)
   assert.equal(native.location().route.params.n,8)
   const result=yield* (action==="push"?native.push(chosen):native.replace(chosen))
   assert.equal(result,"navigated")
   const settled=yield* Queue.take(events)
   assert.equal(settled.boundary._tag,"Ready")
   assert.equal(settled.location._tag,"Final")
   yield* Deferred.await(retired)
   assert.equal(native.location().route._tag,"Final")
   assert.equal(native.location().seq,9)
   assert.deepEqual(attempted,[...Array.from({length:8},(_,i)=>`step:${i+1}`),"chosen","final"])
  }).pipe(Effect.provideService(Router.Router,router))
 }))
}

test("primary: a user push to the intended target starts a new redirect budget",()=>competingNavigation("push"))
test("holdout: an unrelated native replacement starts its own redirect budget",()=>competingNavigation("replace"))

test("negative: genuine consecutive replacement redirects still stop at eight hops",()=>{
 const r=routes(),attempted=[]
 const step=define().root("step",page=>String(page.params.n),page=>Effect.suspend(()=>{
  attempted.push(page.params.n)
  return Effect.fail(redirectTo(r,r.Step({params:{n:page.params.n+1}})))
 }))
 return run(r,Effect.gen(function*(){
  const router=yield* Router.Router
  const result=(yield* observe(r,()=>step).pipe(Stream.filter(s=>s.boundary._tag==="Failed"),Stream.runHead)).value
  assert.equal(result.boundary.issue._tag,"Unavailable")
  assert.match(result.boundary.issue.message,/looping route redirect/)
  assert.equal(router.location().seq,8)
  assert.equal(router.location().route.params.n,9)
  assert.deepEqual(attempted,[1,2,3,4,5,6,7,8,9])
 }))
})
