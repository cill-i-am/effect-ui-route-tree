import {Route,Router} from "@effect/ui"
import {Deferred,Effect,Fiber,Option,Queue,Schema,SchemaGetter,Stream} from "effect"
import {data,define,type Snapshot} from "effect-ui-route-tree"
import {shareRefreshableSection,type RefreshableSectionSession} from "effect-ui-route-tree/effect-ui"

const Resource=Schema.Struct({owner:Schema.String,selection:Schema.String})
type Resource=typeof Resource.Type
const Acknowledgement=Schema.Struct({resource:Resource,value:Schema.String})
type Acknowledgement=typeof Acknowledgement.Type
const identity=(key:Resource)=>JSON.stringify([key.owner,key.selection])
const label=(key:Resource)=>`${key.owner}:${key.selection}`
type Kind="presentation"|"resource"
type Policy="resource"|"same-visit"|"unconditional"
type Fixture<U extends Router.Routes>={routes:U;initial:string;key:(r:U["Type"])=>Resource;
 navigate:(router:Router.Router,r:U["Type"],kind:Kind)=>Effect.Effect<Router.PatchOutcome|Router.Outcome>}

// The response is a domain acknowledgement, not a route retry ticket.
function badRefresh(session:RefreshableSectionSession<unknown>,ack:Acknowledgement){
 // @ts-expect-error The mutation acknowledgement itself is not a refresh target.
 return session.refresh(ack,{timeout:500})
}
void badRefresh

export function exercise<U extends Router.Routes>(fixture:Fixture<U>,kind:Kind,policy:Policy="resource"){
 return Effect.runPromise(Effect.scoped(Effect.gen(function*(){
  const router=yield* Router.Router,events=yield* Queue.unbounded<Snapshot<U["Type"]>>()
  const started=yield* Deferred.make<void>(),complete=yield* Deferred.make<void>()
  const store=new Map<string,string>(),reads:string[]=[],owners:string[]=[],writes:string[]=[]
  let draft={revision:1,text:"submitted draft"},status="editing"
  const d=define<U["Type"]>(),parent=d.fromDeps(undefined,"owner",{deps:r=>fixture.key(r).owner,
   load:key=>Effect.sync(()=>{owners.push(key);return key})})
  const detail=d.fromDeps(parent,"detail",{deps:fixture.key,load:key=>Effect.sync(()=>{
   reads.push(label(key));return store.get(identity(key))??"original"
  })})
  const section=yield* shareRefreshableSection(fixture.routes,()=>detail)
  yield* section.changes.pipe(Stream.filter(e=>e._tag==="Matched"&&e.snapshot.boundary._tag==="Ready"),
   Stream.runForEach(e=>e._tag==="Matched"?Queue.offer(events,e.snapshot):Effect.void),Effect.forkScoped({startImmediately:true}))
  const first=yield* Queue.take(events),submitted=fixture.key(first.location),origin=router.location().seq,revision=draft.revision
  // The fake transport belongs to this editor operation, not the outgoing route
  // loader. Its only mutation is to this in-process fixture's data store.
  const save=yield* Effect.forkScoped(Effect.gen(function*(){
   writes.push(label(submitted));yield* Deferred.succeed(started,undefined);yield* Deferred.await(complete)
   store.set(identity(submitted),"saved")
   const body:unknown={resource:submitted,value:"saved"}
   const ack=yield* Schema.decodeUnknownEffect(Acknowledgement)(body)
   if(identity(ack.resource)!==identity(submitted))throw new Error("Unmatched acknowledgement")
   const current=fixture.routes.parse(router.location().url)
   const selected=Option.isSome(current)&&identity(fixture.key(current.value))===identity(ack.resource)
   const refresh=policy==="unconditional"||policy==="same-visit"&&router.location().seq===origin||policy==="resource"&&selected
   const receipt=refresh?yield* section.refresh(detail.id,{timeout:"1 second"}):"Skipped"
   const feedback=router.location().seq===origin&&draft.revision===revision
   if(feedback)status="saved"
   return {receipt,feedback}
  }),{startImmediately:true})
  yield* Deferred.await(started)
  yield* fixture.navigate(router,first.location,kind)
  const moved=yield* Queue.take(events),movedSeq=router.location().seq
  if(movedSeq===origin)throw new Error("Expected a new native visit")
  draft={revision:revision+1,text:"new draft"}
  const beforeAck={visible:data(moved,detail),reads:[...reads]}
  yield* Deferred.succeed(complete,undefined)
  const completion=yield* Fiber.join(save)
  const live=completion.receipt==="Ready"?yield* Queue.take(events):moved
  const afterAck={key:label(fixture.key(live.location)),visible:data(live,detail),reads:[...reads],...completion,draft:draft.text,status}
  yield* router.back
  const back=yield* Queue.take(events)
  return {origin:label(submitted),writes,owners,beforeAck,afterAck,back:{key:label(fixture.key(back.location)),visible:data(back,detail),reads}}
 })).pipe(Effect.provide(Router.memory({routes:fixture.routes,url:fixture.initial})),Effect.timeout("3 seconds")))
}

const projects=Route.union({Detail:Route.make("/projects/:id/report",{params:{id:Schema.Int},
 search:{edition:Schema.Int,panel:Schema.Literals(["summary","full"])}})})
type Project=typeof projects.Type
export const project={routes:projects,initial:"/projects/41/report?edition=1&panel=summary",
 key:(r:Project)=>({owner:String(r.params.id),selection:String(r.search.edition)}),
 navigate:(router:Router.Router,r:Project,kind:Kind)=>router.patchSearch(r,kind==="presentation"?{panel:"full"}:{edition:2},{history:"push"})
} satisfies Fixture<typeof projects>

const language=Schema.Literals(["en","EN","ga","GA"]).pipe(Schema.decodeTo(Schema.Literals(["en","ga"]),{
 decode:SchemaGetter.transform(v=>v==="en"||v==="EN"?"en":"ga"),encode:SchemaGetter.transform(v=>v)
}))
const archives=Route.union({Detail:Route.make("/archive/:shelf/:edition/events",{params:{shelf:Schema.String,edition:Schema.Int},
 search:{lang:language,panel:Schema.Literals(["summary","full"])}})})
type Archive=typeof archives.Type
export const archive={routes:archives,initial:"/archive/%C3%89t%C3%A9/7/events?lang=EN&panel=summary",
 key:(r:Archive)=>({owner:`${r.params.shelf}:${r.params.edition}`,selection:r.search.lang}),
 navigate:(router:Router.Router,r:Archive,kind:Kind)=>router.patchSearch(r,kind==="presentation"?{panel:"full"}:{lang:"ga"},{history:"push"})
} satisfies Fixture<typeof archives>
