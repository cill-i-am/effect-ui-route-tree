// Check the producer's actual public export map and generated declarations, not ../src.
import { Route, Router } from "@effect/ui"
import { Context, Effect, Layer, Schema, Stream } from "effect"
import { atRoute, data, define, type RouteSelection, type Snapshot } from "effect-ui-route-tree"
import { observe } from "effect-ui-route-tree/effect-ui"

const pages = Route.union({ Home: Route.make("/"), Run: Route.make("/runs/:id", {params:{id:Schema.Number}}) })
class Store extends Context.Service<Store, {label:(id:number)=>string}>()("contract/Store") {}
const root=define<typeof pages.Type>().root("root",()=>"",()=>Effect.void)
const run=define<typeof pages.cases.Run.Type>().fromDeps(root,"run",{
  deps:page=>page.params.id,
  load:id=>Store.use(service=>Effect.succeed({label:service.label(id)}))
})
const exactId:"run"=run.id
declare const snapshot:Snapshot<typeof pages.Type>
// @ts-expect-error Published layout order is readonly; reverse a copy for a local ledger.
snapshot.frames.reverse()
const label:string|undefined=data(snapshot,run)?.label
const selectedValue=data(snapshot,snapshot.location._tag==="Run"?run:root)
const parentOrRun:void|{label:string}=selectedValue
// @ts-expect-error A selected producer can be the shell, which loaded no record.
const runRecord:{label:string}=selectedValue
void [parentOrRun,runRecord]
// @ts-expect-error a missing route has no guaranteed loader output
const definite:string=data(snapshot,run)?.label
const pick=pages.match({Home:page=>atRoute(page,root),Run:page=>atRoute(page,run)})
const routed:Stream.Stream<unknown,never,Router.Router|Store>=observe(pages,pick)
// @ts-expect-error declarations must not silently discharge the caller's service
const missingStore:Stream.Stream<unknown,never,Router.Router>=observe(pages,pick)
// @ts-expect-error the native Home case has no numeric run ID
atRoute(pages.Home(),run)
void [exactId,label,definite,routed,missingStore]

// An empty service environment stays never with either TS optional-property mode.
const plain:Stream.Stream<unknown,never,Router.Router>=observe(pages,()=>root)
Effect.runFork(Stream.runDrain(plain).pipe(Effect.provide(Router.memory({routes:pages,url:"/"}))))

import {shareRefreshableSection,type RefreshReceipt} from "effect-ui-route-tree/effect-ui"
const receipts=Effect.gen(function*(){
 const observed=yield* shareRefreshableSection(pages,pick)
 const result:RefreshReceipt=yield* observed.refresh(run.id,{timeout:"1 second"})
 const targets:readonly string[]=[run.id,"unmounted-feature"]
 const grouped:RefreshReceipt=yield* observed.refresh(targets,{timeout:100}); void grouped
 // @ts-expect-error one-use failure tickets are not ordinary group targets
 yield* observed.refresh([run.id,{_tag:"RouteRetry",id:"x"}],{timeout:100})
 // The previous individual-command vocabulary remains a compatible exhaustive union.
 const single=(c:import("effect-ui-route-tree/effect-ui").Revalidation)=>typeof c==="string"?c:c.id; void single
 // @ts-expect-error receipts require a bounded wait, not a fire-and-forget command
 yield* observed.refresh(run.id)
 // @ts-expect-error unrecognized command objects are not route retry tickets
 yield* observed.refresh({target:"run"},{timeout:5})
 return result
})
// @ts-expect-error the real Store requirement is not discharged by the new observer
const unprovided:Effect.Effect<RefreshReceipt,never,Router.Router|import("effect").Scope.Scope>=receipts
void unprovided

declare const visitReceipt: import("effect-ui-route-tree/effect-ui").RefreshableSectionSession<{}>;
const passiveReceipt: Effect.Effect<import("effect-ui-route-tree/effect-ui").VisitOutcome> =
  visitReceipt.awaitVisit(0, {timeout:"1 second"})
// @ts-expect-error A URL is not a captured native navigation sequence.
visitReceipt.awaitVisit("/reports/A", {timeout:10})
// @ts-expect-error Passive waiting requires an explicit deadline.
visitReceipt.awaitVisit(0)
void passiveReceipt

import type {PaneRestoration} from "effect-ui-route-tree/panes"
declare const paneHost:PaneRestoration,viewport:HTMLElement,traversal:boolean
paneHost.bind(viewport,"workflow",{content:viewport.firstElementChild,restore:traversal})
// @ts-expect-error the caller can indicate an actual traversal, not supply old coordinates
paneHost.bind(viewport,"workflow",{restore:[0,700]})

// Policy authoring: handling precisely the issue a route produced must discharge it.
import {forbidden,notFound,unavailable,type RouteIssue} from "effect-ui-route-tree"
import {redirectTo} from "effect-ui-route-tree/effect-ui"
const policy=(ok:boolean)=>Effect.fail(ok?forbidden("Not admitted"):unavailable("Try later"))
const recoveredPolicy:Effect.Effect<string,Extract<RouteIssue,{_tag:"Unavailable"}>>=
 policy(false).pipe(Effect.catchTag("Forbidden",e=>Effect.succeed(e.message)))
const ownMessage:string=notFound("Missing").message
const ownTarget:string=redirectTo(pages,pages.Home()).to
declare const showingRuns:boolean
const activeSection=showingRuns?pages.subset(["Run"]):pages.subset(["Home"])
const dynamicTarget=showingRuns?pages.Run({params:{id:1}}):pages.Home()
redirectTo(pages,dynamicTarget)
// @ts-expect-error The active section may only own Home.
redirectTo(activeSection,pages.Run({params:{id:1}}))
// @ts-expect-error catchTag only handled Forbidden; Unavailable still exists
const allCaught:Effect.Effect<string>=recoveredPolicy
// @ts-expect-error generic errors still need to be discriminated before accessing a message
const issueMessage=(i:RouteIssue):string=>i.message
void [ownMessage,ownTarget,allCaught,issueMessage]

// Named module interfaces need no invented string index. The domain input remains exact;
// a bare object or constructor is not a known data declaration.
interface SavedFilter { page:number; tags:string[] }
interface ReportDeps { readonly report:string; readonly filter:SavedFilter }
declare const namedDependencies:ReportDeps, opaqueObject:object
declare abstract class ConstructOnly {readonly value:number}
const namedReport=define<string>().fromDeps(undefined,"named",{ownership:"snapshot",deps:()=>namedDependencies,load:v=>{
 const id:string=v.report
 // @ts-expect-error owned inputs are captured, even inside a named nested interface
 v.filter.tags.push("x")
 return Effect.succeed(id)
}})
// @ts-expect-error opaque object cannot promise declarative data fields
define<string>().fromDeps(undefined,"unknown",{deps:()=>opaqueObject,load:()=>Effect.void})
// @ts-expect-error a constructor cannot be converted to a JSON record by mapping its prototype
define<string>().fromDeps(undefined,"ctor",{deps:()=>ConstructOnly,load:()=>Effect.void})
void namedReport

{
  const { RouteConfigurationError } = await import("effect-ui-route-tree")
  const kind: "RouteConfigurationError" = new RouteConfigurationError("config", { cause: 1 })._tag
  void kind
}

// Row identities are opaque local strings; positions are synchronous content-space pixels.
import type { PaneRowAnchor } from "effect-ui-route-tree/panes"
const rowProjection:PaneRowAnchor={capture:y=>({key:"row",start:y-4}),locate:key=>key==="row"?24:undefined}
paneHost.bind(viewport,"events",{rowAnchor:rowProjection})
// @ts-expect-error asynchronous lookups are not a valid viewport-coordinate projection
paneHost.bind(viewport,"events",{rowAnchor:{...rowProjection,locate:async()=>24}})
// @ts-expect-error frame payloads, elements and indices are not stable string row keys
paneHost.bind(viewport,"events",{rowAnchor:{...rowProjection,capture:()=>({key:23,start:10})}})

const runRoutes=define<typeof pages.cases.Run.Type>()
const withStore=runRoutes.provide(root,"withStore",{deps:r=>r.params.id,layer:()=>Layer.succeed(Store,{label:String})})
function chooseStoreParent(local:boolean){
  const layout=runRoutes.child(local?withStore:root,"layout",()=>"",()=>Effect.void)
  return runRoutes.child(layout,"label",()=>"",r=>Store.useSync(s=>s.label(r.params.id)))
}
function checkStoreBoundary(r:typeof pages.cases.Run.Type,local:boolean){
  // @ts-expect-error The root alternative needs a Store from its host.
  const closed:RouteSelection<typeof r,never>=atRoute(r,chooseStoreParent(local))
  return closed
}
