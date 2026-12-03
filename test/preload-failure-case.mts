import {Route,Router} from "@effect/ui"
import {Deferred,Effect,Exit,Fiber,Option,Queue,Schema,SchemaGetter,Stream} from "effect"
import {data,define,notFound,unavailable,type RouteIssue} from "effect-ui-route-tree"
import {shareRefreshableSection,type ObservedSnapshot} from "effect-ui-route-tree/effect-ui"
import {makePublicRead} from "effect-ui-route-tree/intent"

type Key={readonly owner:string;readonly selection:string}
const label=(key:Key)=>`${key.owner}:${key.selection}`
type Fixture<U extends Router.Routes>={routes:U;initial:string;warmHref:string;clickHref:string;otherHref:string;
 owner:(r:U["Type"])=>string;detail:(r:U["Type"])=>Key|undefined;firstKey:string;issue:RouteIssue}
type Mode="join"|"complete"|"cache-exit"

export function exercise<U extends Router.Routes>(fixture:Fixture<U>,mode:Mode){
 return Effect.runPromise(Effect.scoped(Effect.gen(function*(){
  const router=yield* Router.Router,events=yield* Queue.unbounded<ObservedSnapshot<U["Type"]>>()
  const foreground=yield* Queue.unbounded<string>(),began=yield* Deferred.make<void>(),permit=yield* Deferred.make<void>()
  const reads:string[]=[],guards:string[]=[],owners:string[]=[],generations=new Map<string,number>()
  const read=(key:Key)=>Effect.gen(function*(){
   const identity=label(key),generation=(generations.get(identity)??0)+1
   generations.set(identity,generation);reads.push(identity)
   if(identity===fixture.firstKey&&generation===1){
    yield* Deferred.succeed(began,undefined);yield* Deferred.await(permit)
    return yield* Effect.fail(fixture.issue)
   }
   return `${identity}#${generation}`
  })
  const d=define<U["Type"]>()
  const parent=d.fromDeps(undefined,"owner",{deps:fixture.owner,load:owner=>Effect.gen(function*(){
   owners.push(owner)
   if(mode==="cache-exit"){
    // Deliberate misuse: failure wrapped as a successful value is retained.
    const cache=yield* makePublicRead((key:Key)=>Effect.exit(read(key)),{freshFor:"1 minute"})
    const unwrap=(key:Key)=>cache.read(key).pipe(Effect.flatMap(exit=>Exit.isSuccess(exit)?Effect.succeed(exit.value):Effect.failCause(exit.cause)))
    return {read:unwrap,warm:(key:Key)=>unwrap(key).pipe(Effect.ignore)}
   }
   return yield* makePublicRead(read,{freshFor:"1 minute"})
  })})
  const keyOf=(r:U["Type"])=>{const key=fixture.detail(r);if(!key)throw new Error("Expected detail route");return key}
  const detail=d.fromDeps(parent,"detail",{deps:keyOf,beforeLoad:r=>Effect.sync(()=>{guards.push(label(keyOf(r)))}),
   load:(key,publicRead)=>Effect.gen(function*(){
    const borrower=yield* Effect.forkScoped(publicRead.read(key),{startImmediately:true})
    yield* Queue.offer(foreground,label(key))
    return yield* Fiber.join(borrower)
   })})
  const section=yield* shareRefreshableSection(fixture.routes,r=>fixture.detail(r)?detail:parent)
  yield* section.changes.pipe(Stream.filter(e=>e._tag==="Matched"&&e.snapshot.boundary._tag!=="Pending"),
   Stream.runForEach(e=>e._tag==="Matched"?Queue.offer(events,e.snapshot):Effect.void),Effect.forkScoped({startImmediately:true}))
  const list=yield* Queue.take(events),handle=data(list,parent),target=fixture.routes.parse(fixture.warmHref)
  if(!handle||Option.isNone(target))throw new Error("Missing admitted owner or typed warm target")
  const seq=router.location().seq,warming=yield* Effect.forkScoped(handle.warm(keyOf(target.value)),{startImmediately:true})
  yield* Deferred.await(began)
  if(mode==="complete"){
   yield* Deferred.succeed(permit,undefined)
   yield* Fiber.join(warming)
  }
  const onList=yield* section.current
  if(Option.isNone(onList)||onList.value._tag!=="Matched")throw new Error("No current list")
  const warm={tag:onList.value.snapshot.boundary._tag,detail:data(onList.value.snapshot,detail)??null,
   seqSame:router.location().seq===seq,reads:[...reads],guards:[...guards]}
  yield* router.navigate(fixture.clickHref)
  const actualBorrower=yield* Queue.take(foreground),beforeRelease=[...reads]
  if(mode!=="complete"){
   yield* Deferred.succeed(permit,undefined)
   yield* Fiber.join(warming)
  }
  const summarize=(s:ObservedSnapshot<U["Type"]>)=>({tag:s.boundary._tag,
   issue:s.boundary._tag==="Failed"?s.boundary.issue._tag:null,value:data(s,detail)??null,owner:data(s,parent)!==undefined})
  const committed=yield* Queue.take(events),ticket=committed.boundary._tag==="Failed"?committed.boundary.retry:undefined
  const first={...summarize(committed),reads:[...reads],guards:[...guards]}
  const receipt=ticket?yield* section.refresh(ticket,{timeout:"1 second"}):"NotIssued"
  const retry=ticket?yield* Queue.take(events):committed
  const afterRetry={receipt,...summarize(retry),reads:[...reads],guards:[...guards]}
  yield* router.navigate(fixture.otherHref)
  const other=yield* Queue.take(events)
  const stale=ticket?yield* section.refresh(ticket,{timeout:500}):"NotIssued"
  yield* router.back
  const back=yield* Queue.take(events)
  return {warm,actualBorrower,beforeRelease,first,afterRetry,other:summarize(other),stale,back:summarize(back),reads,guards,owners}
 })).pipe(Effect.provide(Router.memory({routes:fixture.routes,url:fixture.initial})),Effect.timeout("3 seconds")))
}

const projectParams={id:Schema.Int}
const projects=Route.union({List:Route.make("/projects/:id",{params:projectParams}),Detail:Route.make("/projects/:id/report",{
 params:projectParams,search:{edition:Schema.Int}})})
type Project=typeof projects.Type
type ProjectDetail=typeof projects.cases.Detail.Type
const projectKey=(r:ProjectDetail):Key=>({owner:String(r.params.id),selection:String(r.search.edition)})
function badKey(r:typeof projects.cases.List.Type){
 // @ts-expect-error The list has no decoded detail selection to preload.
 return projectKey(r)
}
void badKey
export const project={routes:projects,initial:"/projects/41",warmHref:"/projects/41/report?edition=01",
 clickHref:"/projects/41/report?edition=1",otherHref:"/projects/42/report?edition=1",firstKey:"41:1",
 owner:(r:Project)=>String(r.params.id),detail:(r:Project)=>r._tag==="Detail"?projectKey(r):undefined,
 issue:unavailable("Preview temporarily unavailable")
} satisfies Fixture<typeof projects>

const lang=Schema.Literals(["en","EN","ga","GA"]).pipe(Schema.decodeTo(Schema.Literals(["en","ga"]),{
 decode:SchemaGetter.transform(v=>v==="en"||v==="EN"?"en":"ga"),encode:SchemaGetter.transform(v=>v)
}))
const archiveParams={shelf:Schema.String,edition:Schema.Int}
const archives=Route.union({List:Route.make("/archive/:shelf/:edition",{params:archiveParams}),Detail:Route.make("/archive/:shelf/:edition/events",{
 params:archiveParams,search:{lang}})})
type Archive=typeof archives.Type
export const archive={routes:archives,initial:"/archive/%C3%89t%C3%A9/7",warmHref:"/archive/%C3%89t%C3%A9/7/events?lang=EN",
 clickHref:"/archive/%C3%89t%C3%A9/7/events?lang=en",otherHref:"/archive/Other/7/events?lang=en",firstKey:"Été:7:en",
 owner:(r:Archive)=>`${r.params.shelf}:${r.params.edition}`,
 detail:(r:Archive)=>r._tag==="Detail"?{owner:`${r.params.shelf}:${r.params.edition}`,selection:r.search.lang}:undefined,
 issue:notFound("Public event missing")
} satisfies Fixture<typeof archives>

export function competing<U extends Router.Routes>(fixture:Fixture<U>,healthy:Key,wrongOwner=false){
 return Effect.runPromise(Effect.scoped(Effect.gen(function*(){
  const router=yield* Router.Router,events=yield* Queue.unbounded<ObservedSnapshot<U["Type"]>>()
  const started=yield* Deferred.make<void>(),release=yield* Deferred.make<void>()
  const reads:string[]=[],guards:string[]=[],owners:string[]=[],retired:string[]=[],disposed:string[]=[]
  const d=define<U["Type"]>()
  const parent=d.fromDeps(undefined,"owner",{deps:r=>wrongOwner?"shared":fixture.owner(r),load:owner=>Effect.gen(function*(){
   owners.push(owner)
   yield* Effect.addFinalizer(()=>Effect.sync(()=>retired.push(owner)))
   return yield* makePublicRead((key:Key)=>Effect.gen(function*(){
    const id=label(key)
    reads.push(id)
    yield* Effect.addFinalizer(()=>Effect.sync(()=>disposed.push(id)))
    if(id===fixture.firstKey){
     yield* Deferred.succeed(started,undefined)
     yield* Deferred.await(release)
     return yield* Effect.fail(fixture.issue)
    }
    return id
   }),{freshFor:"1 minute"})
  })})
  const keyOf=(r:U["Type"])=>{const key=fixture.detail(r);if(!key)throw Error("Expected detail");return key}
  const child=d.fromDeps(parent,"detail",{deps:keyOf,beforeLoad:r=>Effect.sync(()=>guards.push(label(keyOf(r)))),load:(key,cache)=>cache.read(key)})
  const section=yield* shareRefreshableSection(fixture.routes,r=>fixture.detail(r)?child:parent)
  yield* section.changes.pipe(Stream.filter(e=>e._tag==="Matched"&&e.snapshot.boundary._tag!=="Pending"),
   Stream.runForEach(e=>e._tag==="Matched"?Queue.offer(events,e.snapshot):Effect.void),Effect.forkScoped({startImmediately:true}))
  const list=yield* Queue.take(events),cache=data(list,parent),target=fixture.routes.parse(fixture.warmHref)
  if(!cache||Option.isNone(target))throw Error("Missing typed owner")
  const a=yield* cache.warm(keyOf(target.value)).pipe(Effect.forkScoped({startImmediately:true}))
  yield* Deferred.await(started)
  const b=yield* cache.warm(healthy).pipe(Effect.forkScoped({startImmediately:true}))
  yield* Fiber.join(b)
  yield* Deferred.succeed(release,undefined)
  yield* Fiber.join(a)
  const before={guards:[...guards],failed:yield* cache.readCached(keyOf(target.value)),healthy:yield* cache.readCached(healthy),seq:router.location().seq}
  yield* router.navigate(fixture.otherHref)
  const next=yield* Queue.take(events)
  return {before,reads,guards,owners,retired:[...retired],disposed:[...disposed],next:data(next,child),boundary:next.boundary._tag}
 })).pipe(Effect.provide(Router.memory({routes:fixture.routes,url:fixture.initial})),Effect.timeout("3 seconds")))
}
