import {Route} from "@effect/ui"
import {Effect,Schema} from "effect"
import {atRoute,data,define,notFound,unavailable} from "effect-ui-route-tree"
import {withRouteResult,type RouteResult} from "effect-ui-route-tree/server"

const routes=Route.union({
 Report:Route.make("/reports/:id",{params:{id:Schema.Int}}),
 Archive:Route.make("/archives/:shelf",{params:{shelf:Schema.String}})
})
type Location=typeof routes.Type
type Failure=Exclude<RouteResult<Location>,{_tag:"Ready"}>
type Buffered={readonly _tag:"Buffered";readonly body:string}
const events:string[]=[]
const key=(r:Location)=>r._tag==="Report"?String(r.params.id):r.params.shelf
const d=define<Location>()
const parent=d.root("resource",key,r=>Effect.acquireRelease(
 Effect.sync(()=>{const id=key(r);events.push("open:"+id);return {id,live:true}}),
 handle=>Effect.sync(()=>{handle.live=false;events.push("close:"+handle.id)})
))
const report=define<typeof routes.cases.Report.Type>().child(parent,"report",r=>String(r.params.id),(r,handle)=>r.params.id===0
 ?Effect.fail(notFound("Report missing")):Effect.succeed(handle))
const archive=define<typeof routes.cases.Archive.Type>().child(parent,"archive",r=>r.params.shelf,(r,handle)=>r.params.shelf==="Été"
 ?Effect.fail(unavailable("Archive unavailable")):Effect.succeed(handle))
const select=routes.match({Report:r=>atRoute(r,report),Archive:r=>atRoute(r,archive)})
const buffered=(location:Location):Effect.Effect<Buffered|Failure>=>withRouteResult(location,select,{timeout:500},result=>{
 if(result._tag!=="Ready")return Effect.sync<Buffered|Failure>(()=>{
  if(events.at(-1)!=="close:"+key(location))throw Error("Failure callback used live route resources")
  return result
 })
 const owner=data(result.snapshot,parent)
 return Effect.sync<Buffered|Failure>(()=>{
  if(!owner?.live)throw Error("Render used closed route")
  events.push("render:"+owner.id)
  return {_tag:"Buffered",body:"record:"+owner.id}
 })
})
const fallbackTree=define<string>().root("fallback",x=>x,id=>Effect.acquireRelease(
 Effect.sync(()=>{events.push("fallback+"+id);return {id,live:true}}),
 h=>Effect.sync(()=>{h.live=false;events.push("fallback-"+h.id)})
))
function status(issue:Failure):number{
 switch(issue._tag){
  case "NotFound":return 404
  case "Forbidden":return 403
  case "Unavailable":return 503
  case "Redirect":return 302
  case "TimedOut":return 504
 }
}
const renderFallback=(issue:Failure)=>withRouteResult(issue._tag,()=>fallbackTree,{timeout:500},r=>Effect.sync(()=>{
 if(r._tag!=="Ready")throw Error("Fallback unavailable")
 const h=data(r.snapshot,fallbackTree)
 if(!h?.live)throw Error("Closed fallback")
 return issue._tag==="TimedOut"?"timeout":issue._tag==="Redirect"?issue.to:`${issue.segment}: ${issue.message}`
}))
async function response(r:Location){
 const result=await Effect.runPromise(buffered(r))
 if(result._tag==="Buffered")return new Response(result.body,{status:200})
 if(result._tag==="Redirect")return new Response(null,{status:302,headers:{Location:result.to}})
 // Failure is a discriminated value, and the original request scope has closed.
 const body=await Effect.runPromise(renderFallback(result))
 return new Response(body,{status:status(result)})
}
function invalidRecovery(issue:Failure){
 // @ts-expect-error Failed acquisitions have no live snapshot or route handle.
 return data(issue.snapshot,parent)
}
void invalidRecovery
const first=await response(routes.Report({params:{id:7}}))
const second=await response(routes.Report({params:{id:0}}))
const third=await response(routes.Archive({params:{shelf:"Été"}}))
const actual={responses:await Promise.all([first,second,third].map(async r=>[r.status,await r.text()])),events}
console.log(JSON.stringify(actual))
const expected={responses:[[200,"record:7"],[404,"report: Report missing"],[503,"archive: Archive unavailable"]],
 events:["open:7","render:7","close:7","open:0","close:0","fallback+NotFound","fallback-NotFound","open:Été","close:Été","fallback+Unavailable","fallback-Unavailable"]}
if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error("Wrong response or ownership")
