import assert from "node:assert/strict"
import test from "node:test"
import {Route,Router} from "@effect/ui"
import {Deferred,Effect,Queue,Stream} from "effect"
import {define} from "effect-ui-route-tree"
import {observeSection,shareRefreshableSection,shareSection} from "effect-ui-route-tree/effect-ui"

const run=(routes,url,body)=>Effect.runPromise(Effect.scoped(body).pipe(Effect.provide(Router.memory({routes,url})),Effect.timeout("3 seconds")))

test("primary: identical outside href echoes do not reparse or republish the section",()=>{
 const routes=Route.union({Home:Route.make("/"),Report:Route.make("/report")})
 const codec=Route.union({Report:routes.routes.Report}),parse=codec.parse,parsed=[]
 codec.parse=url=>{parsed.push(url);return parse(url)}
 const href="/?src=a%2Bb&src=a+b"
 return run(routes,href,Effect.gen(function*(){
  const router=yield* Router.Router,events=yield* Queue.unbounded()
  const segment=define().root("report",()=>"",()=>Effect.die("outside read"))
  const session=yield* shareSection(codec,()=>segment)
  yield* session.changes.pipe(Stream.runForEach(v=>Queue.offer(events,v)),Effect.forkScoped({startImmediately:true}))
  const first=yield* Queue.take(events)
  assert.equal(first._tag,"Outside")
  yield* router.navigate(href)
  yield* router.navigate(href+"#note")
  const next=yield* Queue.take(events)
  assert.equal(next._tag,"Outside")
  assert.equal(next.location.hash,"#note")
  assert.equal(next.location.seq,first.location.seq)
  yield* router.navigate(href+"#note")
  yield* router.navigate(href+"#next")
  const last=yield* Queue.take(events)
  assert.equal(last._tag,"Outside")
  assert.equal(last.location.hash,"#next")
  // Distinct fragments still notify, but an unchanged path/search needs no new decode.
  assert.deepEqual(parsed,[href])
 }))
})

test("holdout: silent fragment Back and a later native visit expose the correct location and lifecycle",()=>{
 const routes=Route.union({Home:Route.make("/"),Report:Route.make("/report")}),codec=routes.subset(["Report"])
 return run(routes,"/?src=a",Effect.gen(function*(){
  const router=yield* Router.Router,events=yield* Queue.unbounded(),released=yield* Deferred.make()
  let reads=0,releases=0
  const report=define().root("report",()=>"",()=>Effect.acquireRelease(Effect.sync(()=>++reads),()=>
   Effect.sync(()=>++releases).pipe(Effect.andThen(Deferred.succeed(released,undefined)))))
  const session=yield* shareRefreshableSection(codec,()=>report)
  yield* session.changes.pipe(Stream.filter(e=>e._tag==="Outside"||e.snapshot.boundary._tag==="Ready"),
   Stream.runForEach(e=>Queue.offer(events,e)),Effect.forkScoped({startImmediately:true}))
  const initial=yield* Queue.take(events)
  yield* router.navigate("/?src=a#note")
  assert.equal((yield* Queue.take(events)).location.hash,"#note")
  yield* router.back
  assert.equal(router.location().seq,initial.location.seq)
  assert.equal(router.location().hash,"")
  assert.equal((yield* session.current).value.location,router.location())
  assert.equal((yield* Stream.runHead(session.changes)).value.location,router.location())
  assert.equal(yield* session.awaitVisit(initial.location.seq,{timeout:500}),"Outside")
  assert.deepEqual([reads,releases],[0,0])
  yield* router.navigate("/report")
  const entered=yield* Queue.take(events)
  assert.equal(entered._tag,"Matched")
  assert.equal(yield* session.awaitVisit(router.location().seq,{timeout:500}),"Ready")
  assert.deepEqual([reads,releases],[1,0])
  yield* router.back
  const outside=yield* Queue.take(events)
  assert.equal(outside._tag,"Outside")
  assert.equal(outside.location,router.location())
  assert.equal(yield* session.awaitVisit(router.location().seq,{timeout:500}),"Outside")
  yield* Deferred.await(released)
  assert.deepEqual([reads,releases],[1,1])
 }))
})

test("negative: different native locations with the same sequence are not duplicates",()=>{
 const routes=Route.union({Home:Route.make("/"),Report:Route.make("/report")}),codec=routes.subset(["Report"])
 return run(routes,"/",Effect.gen(function*(){
  const router=yield* Router.Router,events=yield* Queue.unbounded()
  const report=define().root("report",()=>"",()=>Effect.die("outside read"))
  yield* observeSection(codec,()=>report).pipe(Stream.runForEach(e=>Queue.offer(events,e)),Effect.forkScoped({startImmediately:true}))
  const initial=yield* Queue.take(events)
  yield* router.navigate("/#first")
  const first=yield* Queue.take(events)
  yield* router.navigate("/#second")
  const second=yield* Queue.take(events)
  assert.notEqual(first.location,second.location)
  assert.deepEqual([initial.location.seq,first.location.seq,second.location.seq],Array(3).fill(initial.location.seq))
  assert.deepEqual([first.location.hash,second.location.hash],["#first","#second"])
 }))
})
