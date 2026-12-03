import {Head,Route,Router} from "@effect/ui"
import {HtmlHead} from "@effect/ui/html"
import {Deferred,Effect,Fiber,Queue,Schema,Stream} from "effect"
import {atRoute,data,define,forbidden,notFound,type Snapshot} from "effect-ui-route-tree"
import {redirectTo,shareRefreshableSection} from "effect-ui-route-tree/effect-ui"

for(const nested of [false,true]){
 const ownerPath=nested?"/shelf/:owner":"/project/:owner"
 const path=ownerPath+(nested?"/entry/:key":"/report/:key")
 const host=Route.union({Overview:Route.make(ownerPath,{params:{owner:Schema.String}}),Detail:Route.make(path,{params:{owner:Schema.String,key:Schema.String}})})
 const routes=host.subset(["Detail"])
 type Location=typeof routes.Type
 const target=(key:string)=>routes.Detail({params:{owner:nested?"west":"7",key}})
 const reads:string[]=[],meta:string[]=[],negative:string[]=[],owners:string[]=[]
 const gate=Deferred.makeUnsafe<string>(),started=Deferred.makeUnsafe<void>()
 const d=define<Location>(),parent=d.fromDeps(undefined,"owner",{deps:r=>r.params.owner,beforeLoad:r=>r.params.owner==="denied"?Effect.fail(forbidden("Denied")):Effect.void,load:id=>Effect.sync(()=>{owners.push(id);return {title:`Owner ${id}`,href:host.print(host.Overview({params:{owner:id}}))}})})
 const leaf=d.fromDeps(parent,"detail",{deps:r=>r.params.key,beforeLoad:r=>r.params.key==="redirect"?Effect.fail(redirectTo(routes,target("winner"))):Effect.void,load:(key)=>Effect.gen(function*(){
  reads.push(key)
  if(key==="slow"){yield* Deferred.succeed(started,undefined);return {title:yield* Deferred.await(gate)}}
  if(key==="missing")return yield* Effect.fail(notFound("Missing record"))
  return {title:key}
 })})
 const view=(snapshot:Snapshot<Location>)=>{
  const owner=data(snapshot,parent),detail=data(snapshot,leaf)
  const child=snapshot.boundary._tag==="Ready"?detail?.title:snapshot.boundary._tag==="Failed"&&snapshot.boundary.segment===leaf.id&&snapshot.boundary.issue._tag==="NotFound"?"Missing record":undefined
  const head=HtmlHead.merge({entries:owner?[Head.title(owner.title),Head.titleTemplate(t=>`${t} · ${owner.title}`),HtmlHead.link({rel:"canonical",href:owner.href})]:[],children:child?[{entries:[Head.title(child)],children:[]}]:[]})
  return {crumbs:[owner?.title,child].filter(x=>x!==undefined),title:head.title,canonical:head.links[0]?.attributes.href}
 }
 await Effect.runPromise(Effect.scoped(Effect.gen(function*(){
  const router=yield* Router.Router,section=yield* shareRefreshableSection(routes,r=>atRoute(r,leaf)),events=yield* Queue.unbounded<Snapshot<Location>>()
  yield* section.changes.pipe(Stream.filter(e=>e._tag==="Matched"&&e.snapshot.boundary._tag!=="Pending"),Stream.runForEach(e=>e._tag==="Matched"?Queue.offer(events,e.snapshot):Effect.void),Effect.forkScoped({startImmediately:true}))
  const take=()=>Effect.gen(function*(){const s=yield* Queue.take(events),v=view(s);meta.push(v.title??"");return v})
  yield* take();yield* router.push(target("slow"));yield* Deferred.await(started)
  const responseObserver=yield* Deferred.await(gate).pipe(Effect.tap(title=>Effect.sync(()=>negative.push(title))),Effect.forkScoped({startImmediately:true}))
  yield* router.push(target("winner"));const winner=yield* take()
  // Simulate a response arriving after cancellation. A separate response-driven
  // title would publish the loser. The snapshot projection never sees it.
  yield* Deferred.succeed(gate,"slow");yield* Fiber.join(responseObserver)
  yield* router.push(target("missing"));const missing=yield* take()
  yield* router.push(target("redirect"));const redirected=yield* take()
  const owner=`Owner ${nested?"west":"7"}`
  const canonical=nested?"/shelf/west":"/project/7"
  if(JSON.stringify(winner)!==JSON.stringify({crumbs:[owner,"winner"],title:`winner · ${owner}`,canonical}))throw Error(JSON.stringify(winner))
  if(JSON.stringify(missing)!==JSON.stringify({crumbs:[owner,"Missing record"],title:`Missing record · ${owner}`,canonical}))throw Error(JSON.stringify(missing))
  if(JSON.stringify(redirected)!==JSON.stringify(winner)||meta.some(t=>t.includes("slow"))||reads.includes("redirect")||owners.length!==1)throw Error(JSON.stringify({meta,reads,owners}))
  yield* router.push(routes.Detail({params:{owner:"denied",key:"private"}}));const denied=yield* take()
  if(denied.crumbs.length!==0||denied.title!==undefined||denied.canonical!==undefined||reads.includes("private"))throw Error(JSON.stringify(denied))
  if(!negative.includes("slow")||meta.some(t=>t.includes("slow")))throw Error("Negative control did not distinguish response-driven title")
  console.log(JSON.stringify({nested,winner,missing,redirected,denied,meta,reads,owners,negative}))
 })).pipe(Effect.provide(Router.memory({routes:host,url:routes.print(target("initial"))})),Effect.timeout("3 seconds")))
}
