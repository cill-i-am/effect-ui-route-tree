import {Route,Router,type Renderer} from "@effect/ui"
import {Html,HtmlHydrate,HtmlServer} from "@effect/ui/html"
import {Effect,Exit,Option,Queue,Schema,SchemaGetter,Stream} from "effect"
import {data,define,matchFrame,type Snapshot} from "effect-ui-route-tree"
import {observe} from "effect-ui-route-tree/effect-ui"
import {withRouteResult} from "effect-ui-route-tree/server"

const Payload=Schema.Struct({key:Schema.String,title:Schema.String})
type Payload=typeof Payload.Type
const Props=Schema.Struct({routeKey:Schema.String,publicData:Payload})
type Props=typeof Props.Type
const Page=Html.component({name:"PublicDocument",props:Props,model:Schema.Struct({}),message:Schema.Never}).make({
 init:()=>({}),update:$=>$.model,view:h=>h.h1(h.props.publicData.title)
})
const check=(condition:unknown,message:string)=>{if(!condition)throw new Error(message)}
type Fixture<U extends Router.Routes>={routes:U;serverLocation:U["Type"];exactUrl:string;otherUrl:string;owner:(r:U["Type"])=>string;key:(r:U["Type"])=>string}
type Ledger={opened:string[];closed:string[];physical:string[];guards:string[];loads:string[];seeded:string[]}
const ledger=():Ledger=>({opened:[],closed:[],physical:[],guards:[],loads:[],seeded:[]})

function tree<U extends Router.Routes>(fixture:Fixture<U>,log:Ledger,read:(r:U["Type"])=>Effect.Effect<Payload>){
 const d=define<U["Type"]>()
 const parent=d.root("owner",fixture.owner,r=>Effect.acquireRelease(Effect.sync(()=>{
  const lease={owner:fixture.owner(r),open:true};log.opened.push(lease.owner);return lease
 }),lease=>Effect.sync(()=>{lease.open=false;log.closed.push(lease.owner)})),{beforeLoad:r=>Effect.sync(()=>{log.guards.push(fixture.key(r))})})
 const child=d.child(parent,"public-report",fixture.key,(r,lease)=>Effect.suspend(()=>{
  if(!lease.open||lease.owner!==fixture.owner(r))throw new Error("Wrong live owner")
  log.loads.push(fixture.key(r));return read(r)
 }))
 return {parent,child}
}
const physical=<U extends Router.Routes>(fixture:Fixture<U>,log:Ledger,r:U["Type"])=>Effect.sync(()=>{
 const key=fixture.key(r);log.physical.push(key);return {key,title:`Public ${key}`}
})

async function exercise<U extends Router.Routes>(fixture:Fixture<U>){
 const serverLog=ledger(),server=tree(fixture,serverLog,r=>physical(fixture,serverLog,r)),location=fixture.serverLocation
 const result=await Effect.runPromise(withRouteResult(location,()=>server.child,{timeout:500},out=>Effect.gen(function*(){
  if(out._tag!=="Ready")throw new Error(out._tag)
  const dto=data(out.snapshot,server.child),lease=data(out.snapshot,server.parent)
  if(!dto||!lease?.open)throw new Error("Missing live server frames")
  // A shallow DTO copy intentionally loses the local frame ownership witness.
  const detached={...out.snapshot,frames:out.snapshot.frames.map(f=>({...f}))}
  const detachedOwns=Option.isSome(matchFrame(detached,server.child))
  const rendered=yield* HtmlServer.renderToHtml(Page,{routeKey:fixture.routes.print(out.snapshot.location),publicData:dto},{includeProps:true})
  return {state:rendered.state,html:rendered.html,detachedOwns}
 })))
 check(serverLog.opened.length===1&&serverLog.closed.length===1&&!result.detachedOwns,"server lifetime or frame witness escaped")
 const wire=JSON.stringify(result.state),raw:unknown=JSON.parse(wire)
 const state:Renderer.State=Schema.decodeUnknownSync(Schema.Record(Schema.String,Schema.Unknown))(raw)
 check(!wire.includes('"open"')&&!wire.includes('"frames"'),"resource or frame serialized")
 const decoded=await Effect.runPromise(HtmlHydrate.decodeProps(Page,state))
 check(decoded.routeKey===fixture.routes.print(location)&&decoded.publicData.key===fixture.key(location),"decoded DTO identity changed")
 const invalid:Renderer.State={...state,"~props":{routeKey:decoded.routeKey,publicData:{key:decoded.publicData.key,title:7}}}
 const invalidRejected=Exit.isFailure(await Effect.runPromiseExit(HtmlHydrate.decodeProps(Page,invalid)))
 check(invalidRejected,"invalid public DTO accepted")

 const client=async(initialUrl:string,override?:Props)=>{
  const log=ledger()
  const summary=await Effect.runPromise(Effect.scoped(Effect.gen(function*(){
   const router=yield* Router.Router,current=yield* Router.currentRoute(fixture.routes),initialSeq=router.location().seq
   const props=override??(yield* HtmlHydrate.decodeProps(Page,state))
   // This is a one-shot application DTO, not a restored route frame or admission result.
   let seed:Props|undefined=props.routeKey===fixture.routes.print(current)&&props.publicData.key===fixture.key(current)?props:undefined
   const nodes=tree(fixture,log,r=>Effect.suspend(()=>{
    const candidate=seed;seed=undefined
    if(candidate&&router.location().seq===initialSeq&&candidate.routeKey===fixture.routes.print(r)&&candidate.publicData.key===fixture.key(r)){
     log.seeded.push(candidate.publicData.key);return Effect.succeed(candidate.publicData)
    }
    return physical(fixture,log,r)
   }))
   const events=yield* Queue.unbounded<Snapshot<U["Type"]>>()
   yield* observe(fixture.routes,()=>nodes.child).pipe(Stream.filter(s=>s.boundary._tag==="Ready"),Stream.runForEach(s=>Queue.offer(events,s)),Effect.forkScoped({startImmediately:true}))
   const next=()=>Effect.gen(function*(){const s=yield* Queue.take(events),dto=data(s,nodes.child),parent=data(s,nodes.parent)
    if(!dto||!parent?.open||dto.key!==fixture.key(s.location))throw new Error("Wrong public frame")
    if(data(s,server.child)!==undefined||data(s,server.parent)!==undefined)throw new Error("Server segment owns client frame")
    return {key:dto.key,title:dto.title,route:fixture.routes.print(s.location)}
   })
   const first=yield* next(),firstPhysical=[...log.physical]
   yield* router.navigate(initialUrl===fixture.exactUrl?fixture.otherUrl:fixture.exactUrl)
   const second=yield* next()
   yield* router.back
   const third=yield* next()
   return {first,second,third,firstPhysical}
  })).pipe(Effect.provide(Router.memory({routes:fixture.routes,url:initialUrl})),Effect.timeout("3 seconds")))
  return {...summary,...log}
 }
 const exact=await client(fixture.exactUrl),different=await client(fixture.otherUrl),wrongIdentity=await client(fixture.exactUrl,{...decoded,publicData:{...decoded.publicData,key:"other-public-key"}})
 const wrongRoute=await client(fixture.exactUrl,{...decoded,routeKey:"/another-document"})
 check(exact.first.title===`Public ${fixture.key(location)}`,"Wrong client title")
 check(exact.firstPhysical.length===0&&exact.seeded.length===1&&exact.loads.length===3&&exact.guards.length===3&&exact.physical.length===2,"exact DTO failed to avoid only the first public read")
 check(different.firstPhysical.length===1&&different.seeded.length===0&&different.physical.length===3,"different URL reused old DTO")
 check(wrongIdentity.firstPhysical.length===1&&wrongIdentity.seeded.length===0,"cross-field identity mismatch reused DTO")
 check(wrongRoute.firstPhysical.length===1&&wrongRoute.seeded.length===0,"route identity mismatch reused DTO")
 check([exact,different,wrongIdentity,wrongRoute].every(r=>r.opened.length===r.closed.length&&r.loads.length===3&&r.guards.length===3),"client route ownership was not fresh")
 return {server:{physical:serverLog.physical,opened:serverLog.opened,closed:serverLog.closed,html:result.html,detachedOwns:result.detachedOwns,invalidRejected},exact,different,
  wrongIdentity:{firstPhysical:wrongIdentity.firstPhysical,seeded:wrongIdentity.seeded},wrongRoute:{firstPhysical:wrongRoute.firstPhysical,seeded:wrongRoute.seeded}}
}

const projectRoutes=Route.union({Report:Route.make("/projects/:id/report",{params:{id:Schema.Int},search:{revision:Schema.Int}})})
type Project=typeof projectRoutes.Type
const project={routes:projectRoutes,serverLocation:Option.getOrThrow(projectRoutes.parse("/projects/041/report?revision=07")),exactUrl:"/projects/41/report?revision=7",otherUrl:"/projects/42/report?revision=7",
 owner:(r:Project)=>String(r.params.id),key:(r:Project)=>`${r.params.id}:${r.search.revision}`} satisfies Fixture<typeof projectRoutes>
const language=Schema.Literals(["en","EN","ga","GA"]).pipe(Schema.decodeTo(Schema.Literals(["en","ga"]),{
 decode:SchemaGetter.transform(v=>v==="en"||v==="EN"?"en":"ga"),encode:SchemaGetter.transform(v=>v)
}))
const archiveRoutes=Route.union({Report:Route.make("/archive/:shelf/report",{params:{shelf:Schema.String},search:{language,edition:Schema.Int}})})
type Archive=typeof archiveRoutes.Type
const archive={routes:archiveRoutes,serverLocation:Option.getOrThrow(archiveRoutes.parse("/archive/%C3%89t%C3%A9/report?language=GA&edition=07")),exactUrl:"/archive/%C3%89t%C3%A9/report?language=ga&edition=7",otherUrl:"/archive/%C3%89t%C3%A9/report?language=en&edition=7",
 owner:(r:Archive)=>r.params.shelf,key:(r:Archive)=>`${r.params.shelf}:${r.search.language}:${r.search.edition}`} satisfies Fixture<typeof archiveRoutes>
console.log(JSON.stringify({primary:await exercise(project),holdout:await exercise(archive)},null,2))
