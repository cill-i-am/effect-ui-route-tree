import {Route,Router} from "@effect/ui"
import {Cause,Deferred,Effect,Exit,Fiber,Queue,Schema,SchemaGetter,Stream} from "effect"
import {data,define,type Snapshot} from "effect-ui-route-tree"
import {observe} from "effect-ui-route-tree/effect-ui"
import {makePublicRead} from "effect-ui-route-tree/intent"

type Mode="request"|"direct"|"view-in-key"|"public-fresh"|"public-default"
type Case<U extends Router.Routes>={
 routes:U;initial:string;held:string;depart:string
 initialKey:string;heldKey:string;departKey:string
 owner:(r:U["Type"])=>string;key:(r:U["Type"])=>string;panel:(r:U["Type"])=>string
 present:(router:Router.Router,r:U["Type"])=>Effect.Effect<Router.PatchOutcome|Router.Outcome>
}

// Request and result have separate scopes: a view-only navigation may cancel
// its join, but the committed request frame stays with the same decoded key.
export function exercise<U extends Router.Routes>(fixture:Case<U>,mode:Mode){
 return Effect.runPromise(Effect.scoped(Effect.gen(function*(){
  const router=yield* Router.Router,events=yield* Queue.unbounded<Snapshot<U["Type"]>>()
  const started=yield* Queue.unbounded<string>(),permit=yield* Deferred.make<void>(),departPermit=yield* Deferred.make<void>()
  const starts:string[]=[],cancels:string[]=[],owners:string[]=[],admissions:string[]=[],generations=new Map<string,number>()
  const read=(key:string)=>Effect.gen(function*(){
   starts.push(key);const generation=(generations.get(key)??0)+1;generations.set(key,generation)
   yield* Queue.offer(started,key)
   if(key===fixture.heldKey)yield* Deferred.await(permit)
   if(key===fixture.departKey)yield* Deferred.await(departPermit)
   return `${key}#${generation}`
  }).pipe(Effect.onExit(exit=>Effect.sync(()=>{
   if(Exit.isFailure(exit)&&Cause.hasInterrupts(exit.cause))cancels.push(key)
  })))
  const cached=mode==="public-fresh"||mode==="public-default"
  const d=define<U["Type"]>(),owner=d.fromDeps(undefined,"owner",{
   deps:fixture.owner,
   load:key=>Effect.gen(function*(){
    owners.push(key)
    // This is a public, immutable fixture read, not session data or admission.
    // The cache belongs to the retained owner, not to the result's view scope.
    return cached?yield* makePublicRead(read,{capacity:8,...(mode==="public-fresh"&&{freshFor:"1 minute"})}):undefined
   }),
   ...(cached&&{beforeLoad:(route:U["Type"])=>Effect.sync(()=>{admissions.push(fixture.key(route))})})
  })
  const deps=(r:U["Type"])=>({key:fixture.key(r),view:mode==="view-in-key"?fixture.panel(r):null})
  const request=d.fromDeps(owner,"request",{deps,load:(input,publicRead)=>(publicRead?.read(input.key)??read(input.key)).pipe(Effect.forkScoped({startImmediately:true}))})
  const result=d.child(request,"result",()=>"",(_,fiber)=>Fiber.join(fiber))
  const direct=d.fromDeps(owner,"direct",{deps,load:input=>read(input.key)})
  const selected=mode==="direct"?direct:result
  yield* observe(fixture.routes,()=>selected).pipe(Stream.runForEach(s=>Queue.offer(events,s)),Effect.forkScoped({startImmediately:true}))
  const next=(tag:"Pending"|"Ready",key:string,panel:string)=>Effect.gen(function*(){
   while(true){const s=yield* Queue.take(events);if(s.boundary._tag===tag&&fixture.key(s.location)===key&&fixture.panel(s.location)===panel)return s}
  })
  const waitStart=(key:string)=>Effect.gen(function*(){while((yield* Queue.take(started))!==key){/* previous request */}})
  const initial=yield* next("Ready",fixture.initialKey,"summary")
  yield* router.navigate(fixture.held)
  const held=yield* next("Pending",fixture.heldKey,"summary")
  yield* waitStart(fixture.heldKey)
  yield* fixture.present(router,held.location)
  yield* next("Pending",fixture.heldKey,"full")
  yield* Deferred.succeed(permit,undefined)
  const visible=yield* next("Ready",fixture.heldKey,"full")
  const sameKey={starts:[...starts],cancels:[...cancels],result:data(visible,selected),panel:fixture.panel(visible.location)}
  yield* router.navigate(fixture.depart)
  yield* waitStart(fixture.departKey)
  yield* router.back
  const restored=yield* next("Ready",fixture.heldKey,"full")
  yield* Deferred.succeed(departPermit,undefined)
  return {initial:data(initial,selected),sameKey,starts,cancels,owners,restored:data(restored,selected),url:router.location().url,
   ...(cached&&{admissions})}
 })).pipe(Effect.provide(Router.memory({routes:fixture.routes,url:fixture.initial})),Effect.timeout("3 seconds")))
}

const projectRoutes=Route.union({Detail:Route.make("/projects/:id/report",{
 params:{id:Schema.Int},search:{edition:Schema.Int,panel:Schema.Literals(["summary","full"])}
})})
type Project=typeof projectRoutes.Type
const patchPanel=(router:Router.Router,route:Project,patch:Pick<Project["search"],"panel">)=>
 router.patchSearch(route,{panel:patch.panel},{history:"push"})
function badPatch(router:Router.Router,route:Project){
 // @ts-expect-error Presentation controls must not mutate the data selection.
 return patchPanel(router,route,{edition:3})
}
void badPatch
export const project={routes:projectRoutes,initial:"/projects/41/report?edition=01&panel=summary",
 held:"/projects/41/report?edition=2&panel=summary",depart:"/projects/41/report?edition=3&panel=full",
 initialKey:"41:1",heldKey:"41:2",departKey:"41:3",owner:(r:Project)=>String(r.params.id),
 key:(r:Project)=>`${r.params.id}:${r.search.edition}`,panel:(r:Project)=>r.search.panel,
 present:(router:Router.Router,r:Project)=>{
  const wider:Project["search"]={panel:"full",edition:3}
  return patchPanel(router,r,wider)
 }
} satisfies Case<typeof projectRoutes>

const language=Schema.Literals(["en","EN","ga","GA"]).pipe(Schema.decodeTo(Schema.Literals(["en","ga"]),{
 decode:SchemaGetter.transform(v=>v==="en"||v==="EN"?"en":"ga"),encode:SchemaGetter.transform(v=>v)
}))
const archiveRoutes=Route.union({Detail:Route.make("/archive/:shelf/:edition/events",{
 params:{shelf:Schema.String,edition:Schema.Int},search:{lang:language,panel:Schema.Literals(["summary","full"])}
})})
type Archive=typeof archiveRoutes.Type
export const archive={routes:archiveRoutes,initial:"/archive/%C3%89t%C3%A9/7/events?lang=EN&panel=summary",
 held:"/archive/%C3%89t%C3%A9/7/events?lang=ga&panel=summary",depart:"/archive/Other/7/events?lang=ga&panel=full",
 initialKey:"Été:7:en",heldKey:"Été:7:ga",departKey:"Other:7:ga",owner:(r:Archive)=>`${r.params.shelf}:${r.params.edition}`,
 key:(r:Archive)=>`${r.params.shelf}:${r.params.edition}:${r.search.lang}`,panel:(r:Archive)=>r.search.panel,
 present:(router:Router.Router)=>router.navigate("/archive/%C3%89t%C3%A9/7/events?lang=GA&panel=full")
} satisfies Case<typeof archiveRoutes>
