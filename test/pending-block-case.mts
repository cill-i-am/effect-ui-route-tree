import {Route,Router} from "@effect/ui"
import {Deferred,Effect,Exit,Fiber,Queue,Schema,Scope,Stream} from "effect"
import {atRoute,define,type Snapshot} from "effect-ui-route-tree"
import {shareRefreshableSection} from "effect-ui-route-tree/effect-ui"

const assert=(condition:unknown,message:string)=>{if(!condition)throw new Error(message)}

export async function crossPath(mutate=false){
 const routes=Route.union({Home:Route.make("/"),Edit:Route.make("/edit/:id",{params:{id:Schema.Int}}),Review:Route.make("/review/:id",{params:{id:Schema.Int}}),Other:Route.make("/other")})
 const history=Router.memoryHistory("/"),reads:string[]=[],releases:string[]=[]
 const d=define<typeof routes.Type>()
 const root=(id:string)=>d.root(id,()=>id,()=>Effect.acquireRelease(Effect.sync(()=>{reads.push(id);return id}),n=>Effect.sync(()=>releases.push(n))))
 const editor=root("edit"),review=root("review"),home=root("home"),other=root("other")
 const select=routes.match({Home:r=>atRoute(r,home),Edit:r=>atRoute(r,editor),Review:r=>atRoute(r,review),Other:r=>atRoute(r,other)})
 return Effect.runPromise(Effect.scoped(Effect.gen(function*(){
  const router=yield* Router.Router,owner=yield* Effect.scope,events=yield* Queue.unbounded<Snapshot<typeof routes.Type>>()
  yield* router.push(routes.Edit({params:{id:41}}));yield* router.push(routes.Review({params:{id:41}}));yield* router.back
  const section=yield* shareRefreshableSection(routes,select)
  yield* section.changes.pipe(Stream.runForEach(e=>e._tag==="Matched"&&e.snapshot.boundary._tag==="Ready"?Queue.offer(events,e.snapshot):Effect.void),Effect.forkScoped({startImmediately:true}))
  const editorSnapshot=yield* Queue.take(events)
  assert(editorSnapshot.location._tag==="Edit","expected seeded editor")
  const dirty=yield* Scope.fork(owner);yield* Scope.provide(router.block("draft"),dirty)
  let revision=1,attempts=0
  const proposal={from:router.location().seq,revision,to:routes.Review({params:{id:41}})}
  const first=yield* router.push(proposal.to)
  const saving=yield* Deferred.make<void>(),complete=yield* Deferred.make<void>()
  const save=yield* Effect.gen(function*(){
   yield* Deferred.succeed(saving,undefined);yield* Deferred.await(complete)
   if(!mutate&&(router.location().seq!==proposal.from||revision!==proposal.revision))return "Stale"
   attempts++
   yield* Scope.close(dirty,Exit.void)
   return yield* router.push(proposal.to)
  }).pipe(Effect.forkScoped({startImmediately:true}))
  yield* Deferred.await(saving)
  const second=yield* router.push(routes.Other()),back=yield* router.back,forward=yield* router.forward
  const index=history.index()
  history.go(-1);const afterPhysicalBack=[history.index(),router.location().seq]
  history.go(1);const afterPhysicalForward=[history.index(),router.location().seq]
  const kept=[...reads]
  revision++ // The save acknowledgement must not discard this newer draft.
  yield* Deferred.succeed(complete,undefined)
  const result=yield* Fiber.join(save)
  if(result==="navigated")yield* Queue.take(events)
  const state={first,second,back,forward,index,afterPhysicalBack,afterPhysicalForward,from:proposal.from,kept,result,attempts,href:router.location().url,blocked:router.blocked()}
  if(!mutate){assert([first,second,back,forward].every(x=>x==="blocked"),"command escaped dirty block");assert(afterPhysicalBack[0]===index&&afterPhysicalForward[0]===index&&afterPhysicalBack[1]===proposal.from&&afterPhysicalForward[1]===proposal.from,"cross-path history escaped block");assert(result==="Stale"&&attempts===0&&state.href==="/edit/41"&&state.blocked,"stale save resumed navigation")}
  return state
 })).pipe(Effect.provide(Router.memory({routes,history})),Effect.timeout("3 seconds")))
}

export async function samePage(){
 const routes=Route.union({Edit:Route.make("/projects/:id/edit",{params:{id:Schema.Int},search:{edition:Schema.Int}}),Review:Route.make("/projects/:id/review",{params:{id:Schema.Int}})})
 const history=Router.memoryHistory("/projects/41/edit?edition=1"),reads:number[]=[],releases:number[]=[]
 const d=define<typeof routes.cases.Edit.Type>()
 const editor=d.fromDeps(undefined,"editor",{deps:r=>r.search.edition,load:edition=>Effect.acquireRelease(Effect.sync(()=>{reads.push(edition);return edition}),id=>Effect.sync(()=>releases.push(id)))})
 const review=define<typeof routes.cases.Review.Type>().root("review",()=>"review",()=>Effect.succeed("review"))
 const select=routes.match({Edit:r=>atRoute(r,editor),Review:r=>atRoute(r,review)})
 return Effect.runPromise(Effect.scoped(Effect.gen(function*(){
  const router=yield* Router.Router,owner=yield* Effect.scope,events=yield* Queue.unbounded<Snapshot<typeof routes.Type>>()
  yield* router.push(routes.Edit({params:{id:41},search:{edition:2}}));yield* router.push(routes.Review({params:{id:41}}));yield* router.back
  const section=yield* shareRefreshableSection(routes,select)
  yield* section.changes.pipe(Stream.runForEach(e=>e._tag==="Matched"&&e.snapshot.boundary._tag==="Ready"?Queue.offer(events,e.snapshot):Effect.void),Effect.forkScoped({startImmediately:true}))
  yield* Queue.take(events)
  const old=yield* Scope.fork(owner);yield* Scope.provide(router.block("edition-draft"),old)
  const proposal={from:router.location().seq,to:routes.Review({params:{id:41}})}
  assert((yield* router.push(proposal.to))==="blocked","review should be blocked")
  const saving=yield* Deferred.make<void>(),complete=yield* Deferred.make<void>();let attempts=0
  const save=yield* Effect.gen(function*(){
   yield* Deferred.succeed(saving,undefined);yield* Deferred.await(complete)
   if(router.location().seq!==proposal.from)return "Stale"
   attempts++;yield* Scope.close(old,Exit.void);return yield* router.push(proposal.to)
  }).pipe(Effect.forkScoped({startImmediately:true}))
  yield* Deferred.await(saving)
  const commandBack=yield* router.back
  history.go(-1)
  const popped=yield* Queue.take(events),newSeq=router.location().seq
  assert(popped.location._tag==="Edit"&&popped.location.search.edition===1,"expected quiet pop to another decoded edition")
  yield* Scope.close(old,Exit.void)
  const replacement=yield* Scope.fork(owner);yield* Scope.provide(router.block("edition-draft"),replacement)
  history.go(1)
  const returned=yield* Queue.take(events),returnSeq=router.location().seq
  assert(returned.location._tag==="Edit"&&returned.location.search.edition===2,"expected quiet Forward to original edition")
  yield* Scope.close(replacement,Exit.void)
  const newest=yield* Scope.fork(owner);yield* Scope.provide(router.block("edition-draft"),newest)
  yield* Deferred.succeed(complete,undefined)
  const result=yield* Fiber.join(save)
  const state={commandBack,from:proposal.from,newSeq,returnSeq,reads:[...reads],releases:[...releases],result,attempts,href:router.location().url,blocked:router.blocked()}
  assert(commandBack==="blocked"&&newSeq!==proposal.from&&returnSeq!==proposal.from,"native visit distinction missing")
  assert(JSON.stringify(reads)===JSON.stringify([2,1,2])&&JSON.stringify(releases)===JSON.stringify([2,1]),"wrong editor ownership")
  assert(result==="Stale"&&attempts===0&&state.blocked,"old save escaped replacement owner")
  return state
 })).pipe(Effect.provide(Router.memory({routes,history})),Effect.timeout("3 seconds")))
}

