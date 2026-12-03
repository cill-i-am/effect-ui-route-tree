import {Route,Router} from "@effect/ui"
import {Effect,Queue,Schema,Stream} from "effect"
import {atRoute,data,define,notFound,unavailable,type RouteIssue} from "effect-ui-route-tree"
import {shareRefreshableSection,type ObservedSnapshot} from "effect-ui-route-tree/effect-ui"

const check=(actual:unknown,expected:unknown)=>{if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error(JSON.stringify({actual,expected}))}
for(const nested of [false,true]){
 const path=nested?"/shelf/:id/entry":"/project/:id/report",identity=nested?Schema.Literals(["missing","repair"]):Schema.Int
 const routes=Route.union({Detail:Route.make(path,{params:{id:Schema.String},search:{record:identity}})})
 type Location=typeof routes.Type
 const id=nested?"west":"7",missing=nested?"missing":0,repaired=nested?"repair":1
 const initial=routes.Detail({params:{id},search:{record:missing}})
 const d=define<Location>(),reads:string[]=[],parentReads:string[]=[],siblingReads:string[]=[];let available=false
 const parent=d.fromDeps(undefined,"owner",{deps:r=>r.params.id,load:id=>Effect.sync(()=>{parentReads.push(id);return `Owner ${id}`})})
 const leaf=d.fromDeps(parent,"detail",{deps:r=>r.search.record,load:key=>Effect.suspend(():Effect.Effect<string,RouteIssue>=>{
  reads.push(String(key));return key===missing?Effect.fail(notFound("Missing record")):available?Effect.succeed(`Record ${key}`):Effect.fail(unavailable("Temporarily unavailable"))
 })})
 const sibling=d.fromDeps(undefined,"notes",{deps:r=>r.params.id,load:id=>Effect.sync(()=>{siblingReads.push(id);return `Notes ${id}`})})
 const view=(s:ObservedSnapshot<Location>)=>({parent:data(s,parent),record:data(s,leaf)??null,retry:s.boundary._tag==="Failed"&&s.boundary.segment===leaf.id&&s.boundary.issue._tag==="Unavailable"})
 await Effect.runPromise(Effect.scoped(Effect.gen(function*(){
  const router=yield* Router.Router,section=yield* shareRefreshableSection(routes,r=>atRoute(r,leaf)),notes=yield* shareRefreshableSection(routes,r=>atRoute(r,sibling))
  const watch=(session:typeof section)=>Effect.gen(function*(){const q=yield* Queue.unbounded<ObservedSnapshot<Location>>();yield* session.changes.pipe(Stream.filter(e=>e._tag==="Matched"&&e.snapshot.boundary._tag!=="Pending"),Stream.runForEach(e=>e._tag==="Matched"?Queue.offer(q,e.snapshot):Effect.void),Effect.forkScoped({startImmediately:true}));return q})
  const detailEvents=yield* watch(section),noteEvents=yield* watch(notes)
  const first=yield* Queue.take(detailEvents);if(first.boundary._tag!=="Failed"||first.boundary.issue._tag!=="NotFound")throw Error("Expected missing")
  const missingTicket=first.boundary.retry,missingView=view(first);check(missingView,{parent:`Owner ${id}`,record:null,retry:false})
  check(data(yield* Queue.take(noteEvents),sibling),`Notes ${id}`)
  yield* router.patchSearch(initial,{record:repaired});const failed=yield* Queue.take(detailEvents)
  if(failed.boundary._tag!=="Failed"||failed.boundary.issue._tag!=="Unavailable")throw Error("Expected infrastructure failure")
  const retry=failed.boundary.retry,failedView=view(failed);check(failedView,{parent:`Owner ${id}`,record:null,retry:true})
  check(data(yield* Queue.take(noteEvents),sibling),`Notes ${id}`)
  check(yield* section.refresh(missingTicket,{timeout:500}),"Rejected");check(reads,[String(missing),String(repaired)])
  available=true;check(yield* section.refresh(retry,{timeout:500}),"Ready")
  const repairedView=view(yield* Queue.take(detailEvents));check(repairedView,{parent:`Owner ${id}`,record:`Record ${repaired}`,retry:false})
  check(yield* section.refresh(retry,{timeout:500}),"Rejected");check(reads,[String(missing),String(repaired),String(repaired)])
  check(parentReads,[id]);check(siblingReads,[id])
  // Deliberate misuse: segment IDs address the current producer, not the failed visit.
  check(yield* section.refresh(leaf.id,{timeout:500}),"Ready");yield* Queue.take(detailEvents)
  check(reads,[String(missing),String(repaired),String(repaired),String(repaired)])
  console.log(JSON.stringify({nested,missingView,failedView,repairedView,reads,parentReads,siblingReads,stale:"Rejected",idRefresh:"Ready"}))
 })).pipe(Effect.provide(Router.memory({routes,url:routes.print(initial)})),Effect.timeout("3 seconds")))
}
