import {Route,Router} from "@effect/ui"
import {Deferred,Effect,Exit,Fiber,Queue,Schema,Scope,Stream} from "effect"
import {atRoute,data,define,type Snapshot} from "effect-ui-route-tree"
import {shareRefreshableSection} from "effect-ui-route-tree/effect-ui"

export async function leaveBack(nested = false, direct = false) {
 const routes = Route.union({
  Edit: Route.make("/edit", {search:{page:Schema.Int}}),
  Item: Route.make("/folders/:folder/items/:id", {params:{folder:Schema.String,id:Schema.String}}),
  Home: Route.make("/")
 })
 const first = nested ? routes.Item({params:{folder:"東京",id:"a"}}) : routes.Edit({search:{page:1}})
 const second = nested ? routes.Item({params:{folder:"東京",id:"b"}}) : routes.Edit({search:{page:2}})
 const history = Router.memoryHistory(routes.print(first))
 let armed = false
 let requested = false
 const pops: Array<[string, number]> = []
 return Effect.runPromise(Effect.scoped(Effect.gen(function*(){
  const router = yield* Router.Router
  yield* router.push(second)
  const from = router.location().seq
  const unlisten = history.listen(url => pops.push([url, router.location().seq]))
  yield* Effect.addFinalizer(() => Effect.sync(unlisten))
  armed = true
  const outcome = yield* router.push(routes.Home())
  const committed = router.location().seq
  const entries = history.entries()
  let back
  if (requested) {
   requested = false
   back = yield* router.back
  }
  return {from, outcome, committed, entries, back, final:router.location().url, finalSeq:router.location().seq, pops}
 })).pipe(Effect.provide(Router.make({routes,history,onLeave:()=>{
  if (!armed) return
  armed = false
  if (direct) history.go(-1)
  else requested = true
 }}))))
}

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

export async function pathIdentity(nested=false,mutate=false){
 const path=nested?"/shelf/:owner/edit/:record":"/project/:owner/edit/:record"
 const record=nested?Schema.Literals(["ga","en"]):Schema.Int
 const routes=Route.union({Home:Route.make("/"),Edit:Route.make(path,{params:{owner:Schema.String,record},search:{panel:Schema.Literals(["main","notes"])}})})
 const id=nested?"west":"7",first=nested?"ga":1,second=nested?"en":2
 const target=(key:typeof routes.cases.Edit.Type.params.record,panel:"main"|"notes"="main")=>routes.Edit({params:{owner:id,record:key},search:{panel}})
 const history=Router.memoryHistory("/"),reads:string[]=[],owners:string[]=[]
 type Location=typeof routes.Type
 const home=define<Location>().root("home",()=>"home",()=>Effect.void)
 const d=define<typeof routes.cases.Edit.Type>(),parent=d.fromDeps(undefined,"owner",{deps:r=>r.params.owner,load:key=>Effect.sync(()=>{owners.push(key);return key})})
 const leaf=d.fromDeps(parent,"edit",{deps:r=>r.params.record,load:(key,owner)=>Effect.sync(()=>{const label=`${owner}:${key}`;reads.push(label);return label})})
 const select=routes.match({Home:r=>atRoute(r,home),Edit:r=>atRoute(r,leaf)})
 return Effect.runPromise(Effect.scoped(Effect.gen(function*(){
  const router=yield* Router.Router,scope=yield* Effect.scope,events=yield* Queue.unbounded<Snapshot<Location>>()
  yield* router.push(target(first));yield* router.push(target(second))
  const section=yield* shareRefreshableSection(routes,select)
  yield* section.changes.pipe(Stream.runForEach(e=>e._tag==="Matched"&&e.snapshot.boundary._tag==="Ready"?Queue.offer(events,e.snapshot):Effect.void),Effect.forkScoped({startImmediately:true}))
  yield* Queue.take(events)
  const left=yield* Scope.fork(scope),right=yield* Scope.fork(scope)
  yield* Scope.provide(router.block("editor"),left);yield* Scope.provide(router.block("notes"),right)
  const revision=1,proposal={visit:router.location().seq,revision},permit=yield* Deferred.make<void>(),started=yield* Deferred.make<void>()
  const confirmation=yield* Effect.gen(function*(){
   yield* Deferred.succeed(started,undefined);yield* Deferred.await(permit)
   if(!mutate&&(proposal.visit!==router.location().seq||proposal.revision!==revision))return "Stale"
   yield* Scope.close(left,Exit.void);yield* Scope.close(right,Exit.void);return yield* router.back
  }).pipe(Effect.forkScoped({startImmediately:true}))
  yield* Deferred.await(started)
  const blockedPush=yield* router.push(target(first))
  history.go(-1);const blockedBack=history.index()
  assert(blockedBack===2&&router.location().seq===proposal.visit,"cross-record Back escaped dirty scopes")
  const patch=yield* router.patchSearch(target(second),{panel:"notes"},{history:"push"})
  const patched=yield* Queue.take(events),patchIndex=history.index()
  assert(patched.location._tag==="Edit"&&patched.location.search.panel==="notes"&&data(patched,leaf)===`${id}:${second}`,"presentation patch lost record")
  history.go(-1);const popped=yield* Queue.take(events),presentationBack=history.index()
  assert(popped.location._tag==="Edit"&&popped.location.search.panel==="main"&&data(popped,leaf)===`${id}:${second}`,"presentation Back lost record")
  history.go(-1);assert(history.index()===2&&router.location().url===routes.print(target(second)),"cross-record Back escaped after presentation changes")
  const beforeConfirmation=[...reads]
  yield* Deferred.succeed(permit,undefined);const result=yield* Fiber.join(confirmation),stillBlocked=router.blocked()
  let singleOwnerBack:number|null=null
  if(!mutate){
   assert(result==="Stale"&&stillBlocked&&history.index()===2,"stale confirmation released dirty scopes")
   // A valid confirmation releases only its own scope; a second owner still vetoes Back.
   const valid={visit:router.location().seq,revision}
   if(valid.visit===router.location().seq&&valid.revision===revision)yield* Scope.close(left,Exit.void)
   history.go(-1);singleOwnerBack=history.index();assert(singleOwnerBack===2&&router.blocked(),"one confirmation released both scopes")
   if(valid.visit===router.location().seq&&valid.revision===revision)yield* Scope.close(right,Exit.void)
   history.go(-1)
  }
  const committed=yield* Queue.take(events)
  assert(data(committed,leaf)===`${id}:${first}`&&history.index()===1,"Back did not reach prior record")
  return {blockedPush,blockedBack,patch,patchIndex,presentationBack,beforeConfirmation,result,stillBlocked,singleOwnerBack,reads,owners,index:history.index(),depth:history.entries().length}
 })).pipe(Effect.provide(Router.memory({routes,history})),Effect.timeout("3 seconds")))
}

