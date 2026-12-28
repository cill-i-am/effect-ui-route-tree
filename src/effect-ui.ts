import { isLocalRedirect, unavailable } from "./present.js"
import {isTargetList,makeReceiptController,type ReceiptController,type ReceiptRequest,type Refresh} from "./receipt.js"
import type {AwaitVisit} from "./visit.js"
export type {VisitOutcome} from "./visit.js"
export type {RefreshReceipt} from "./receipt.js"
import { Router, type Route } from "@effect/ui"
import { Deferred, Effect, type Duration, Option, Random, type Scope, Stream } from "effect"
import { resolveLifecycle, type Boundary, type RouteRequest, type RouteChoice, type SelectedServices, type RouteSelector, type Snapshot } from "./core.js"

export { redirectTo } from "./redirect-to.js"

import type { RetryTicket } from "./retry-ticket.js"
export { RetryTicket } from "./retry-ticket.js"
export type Revalidation=string|RetryTicket
/** A single target/ticket, or one explicit set of affected feature ids. The
 * shallowest currently selected member covers all matching descendants. */
export type RevalidationInput=Revalidation|readonly string[]
export interface ObservedSnapshot<L> extends Snapshot<L> {
 readonly boundary:Exclude<Boundary,{_tag:"Failed"}>|(Extract<Boundary,{_tag:"Failed"}>&{readonly retry:RetryTicket})
}
export interface ObserveOptions<R> {
 readonly pendingAfter?:Duration.Input
 readonly trace?:boolean
 readonly pending?: "progressive" | "first"
 /** A route ID invalidates only its currently matched subtree. */
 readonly revalidate?: Stream.Stream<RevalidationInput,never,R>
}
export type SectionOutcome<L> =
 | {readonly _tag:"Matched";readonly snapshot:ObservedSnapshot<L>}
 | {readonly _tag:"Outside";readonly location:Router.Location}

/** Matched snapshots only. A native sibling outside the observed union still retires the branch. */
export function observe<U extends Router.Routes,C extends RouteChoice<U["Type"]>,R2=never>(
  routes:U,
  select:(location:U["Type"])=>C,
  options?:ObserveOptions<R2>
):Stream.Stream<ObservedSnapshot<U["Type"]>,never,Router.Router|SelectedServices<C>|R2>
export function observe<U extends Router.Routes,R,R2=never>(
  routes:U,
  select:RouteSelector<U["Type"],R>,
  options?:ObserveOptions<R2>
):Stream.Stream<ObservedSnapshot<U["Type"]>,never,Router.Router|R|R2>
export function observe<U extends Router.Routes,R,R2=never>(
  routes:U,
  select:RouteSelector<U["Type"],R>,
  options:ObserveOptions<R2>={}
):Stream.Stream<ObservedSnapshot<U["Type"]>,never,Router.Router|R|R2> {
 return observeSection(routes,select,options).pipe(Stream.filter(e=>e._tag==="Matched"),Stream.map(e=>e.snapshot))
}

/** Observe a nested union without inventing a catch-all. Outside never carries old section data. */
export function observeSection<U extends Router.Routes,C extends RouteChoice<U["Type"]>,R2=never>(
  routes:U,
  select:(location:U["Type"])=>C,
  options?:ObserveOptions<R2>
):Stream.Stream<SectionOutcome<U["Type"]>,never,Router.Router|SelectedServices<C>|R2>
export function observeSection<U extends Router.Routes,R,R2=never>(
  routes:U,
  select:RouteSelector<U["Type"],R>,
  options?:ObserveOptions<R2>
):Stream.Stream<SectionOutcome<U["Type"]>,never,Router.Router|R|R2>
export function observeSection<U extends Router.Routes,R,R2=never>(
  routes:U,
  select:RouteSelector<U["Type"],R>,
  options:ObserveOptions<R2>={}
):Stream.Stream<SectionOutcome<U["Type"]>,never,Router.Router|R|R2> {
 return sectionSource(routes,select,options)
}

interface StampSink<L> {
 begin:(seq:number,attempt:number)=>void
 record:(value:SectionOutcome<L>,seq:number,attempt:number)=>void
}

function nativeSubset(section:Route.AnyUnion,host:Route.AnyUnion):object|undefined{
 // Native subsets share the base setter and reuse the original definitions.
 // A separately built codec can intentionally reinterpret the same URL.
 if(section.setBase!==host.setBase||!("routes" in section)||!("routes" in host))return
 const own=section.routes,native=host.routes
 if(!own||typeof own!=="object"||!native||typeof native!=="object")return
 if(Object.keys(own).every(tag=>Object.hasOwn(native,tag)&&Reflect.get(own,tag)===Reflect.get(native,tag)))return own
}

function sectionSource<U extends Router.Routes,R,R2>(
 routes:U, select:RouteSelector<U["Type"],R>, options:ObserveOptions<R2>, stamps?:StampSink<U["Type"]>, receipts?:ReceiptController
):Stream.Stream<SectionOutcome<U["Type"]>,never,Router.Router|R|R2> {
 return Stream.unwrap(Effect.gen(function*(){
  const router=yield* Router.Router
  const subset=routes===router.routes?undefined:nativeSubset(routes,router.routes)
  const port=receipts?yield* receipts.connect(()=>router.location().seq):undefined
  let hops=0
  let expectedReplacement:{readonly seq:number;readonly url:string}|undefined
  let pendingDispatch:Deferred.Deferred<void>|undefined
  type L=U["Type"]
  type Outside=Extract<SectionOutcome<L>,{_tag:"Outside"}>
  type Departure={readonly exit:Outside;readonly seq:number;readonly attempt:number}
  type Visit=RouteRequest<L>&{readonly seq:number;readonly attempt:number}
  type Delivery={readonly snapshot:Snapshot<L>;readonly seq:number;readonly attempt:number}
  const publish=(value:SectionOutcome<L>,seq:number,version:number)=>{
   stamps?.record(value,seq,version)
   if(value._tag==="Outside")port?.outside(seq,version)
   else if(value.snapshot.boundary._tag!=="Pending")port?.terminal(seq,version,value.snapshot.boundary._tag)
   return Option.some(value)
  }
  type Member={readonly id:string}
  let selected:{readonly seq:number;readonly branch:readonly Member[]}|undefined
  let carry:{readonly seq:number;readonly members:Set<Member>;receipt?:{request:ReceiptRequest;member:Member}}|undefined
  let attempt=0,matchedSeq:number|undefined
  let outsideLocation:Router.Location|undefined
  let issued:{readonly id:string;readonly segment:string;readonly seq:number}|undefined
  type Source={readonly location:Router.Location;readonly command:RevalidationInput|undefined;readonly receipt?:ReceiptRequest}
  const native=router.changes.pipe(Stream.map((location):Source=>({location,command:undefined})))
  const basic=options.revalidate?Stream.merge(native,options.revalidate.pipe(Stream.map(command=>({location:router.location(),command})))):native
  const requests:Stream.Stream<Source,never,R2>=port?Stream.merge(basic,port.requests.pipe(Stream.map(receipt=>({location:router.location(),command:receipt.command,receipt})))):basic
  const inputs=requests.pipe(Stream.map(({location,command,receipt}):Option.Option<Visit|{outside:Departure}>=>{
   if(receipt&&(!port?.owns(receipt)||receipt.seq!==location.seq)){port?.finish(receipt,"Abandoned");return Option.none()}
   if(location.seq!==router.location().seq){port?.finish(receipt,"Abandoned");return Option.none()}
   if(command===undefined){
    // A native followed href can echo an identical visit (including a fragment
    // edit). Preserve admitted data and suppress exact Outside echoes, but
    // publish a different Outside location even at the same sequence.
    if(matchedSeq===location.seq||outsideLocation===location)return Option.none()
    // Native locations have no writer ID. A matching replacement may be our
    // own dispatch suspended after commit, so keep counting it toward the cap.
    if(expectedReplacement?.seq!==location.seq||location.action!=="replace"||
     expectedReplacement.url!==router.routes.print(location.route))hops=0
    expectedReplacement=undefined
   }
   let invalid:string|undefined
   if(typeof command==="string"||isTargetList(command)){
    // Reject an unrelated command before consuming the ticket, changing the
    // shared replay stamp, re-decoding, or interrupting an actual load.
    // The selected definition chain is authoritative even before a guard
    // exposes its first frame. Caller target order and duplicates do not run
    // multiple admissions, reserve separate receipts, or change membership.
    const member=selected?.branch.find(typeof command==="string"?n=>n.id===command:n=>command.includes(n.id))
    if(!member){port?.finish(receipt,"Rejected");return Option.none()}
    if(selected!.seq!==location.seq){
     // Native history has committed, but its Stream may not have delivered the
     // selection. Only prior members can possibly be retained. Coalesce these
     // references for this exact native sequence; all new members already load.
     if(carry?.seq!==location.seq)carry={seq:location.seq,members:new Set()}
     if(receipt)carry.receipt={request:receipt,member}
     else carry.members.add(member)
     return Option.none()
    }
    invalid=member.id
   }
   else if(command!==undefined){
    if(!issued||command?._tag!=="RouteRetry"||command.id!==issued.id||issued.seq!==location.seq){port?.finish(receipt,"Rejected");return Option.none()}
    invalid=issued.segment
   }
   issued=undefined
   // A subset observes the host winner, including literal-sibling precedence.
   // It must not promote a different match by rerunning its smaller table.
   const version=++attempt
   // A fragment-only native update has the same path/search and visit. Reuse
   // the known miss, but still publish the new Outside location below.
   const sameOutside=command===undefined&&outsideLocation?.seq===location.seq&&outsideLocation.url===location.url
   const parsed=routes===router.routes||subset&&Object.hasOwn(subset,location.route._tag)
    ?Option.some(location.route):subset||sameOutside?Option.none():routes.parse(location.url)
   port?.begin(location.seq,version,receipt);stamps?.begin(location.seq,version)
   // An accepted refresh can supersede a redirect without changing native history.
   if(pendingDispatch){
    if(command!==undefined){hops=0;expectedReplacement=undefined}
    Deferred.doneUnsafe(pendingDispatch,Effect.void)
   }
   if(Option.isNone(parsed)){
    if(carry?.seq===location.seq)port?.finish(carry.receipt?.request,"Rejected")
    matchedSeq=undefined;outsideLocation=location;selected=undefined;carry=undefined
    return Option.some({outside:{exit:{_tag:"Outside",location},seq:location.seq,attempt:version}})
   }
   matchedSeq=location.seq;outsideLocation=undefined
   return Option.some({location:parsed.value as L,seq:location.seq,attempt:version,...(invalid!==undefined&&{invalidateFrom:invalid})})
  }),Stream.filter(Option.isSome),Stream.map(o=>o.value))
  return resolveLifecycle<L,never,R2,R,Departure,Visit,Delivery>(inputs,select,{pending:options.pending??"progressive",trace:options.trace===true,...(options.pendingAfter!==undefined&&{pendingAfter:options.pendingAfter})},
   (snapshot,input)=>({snapshot,seq:input.seq,attempt:input.attempt}),
   options.revalidate===undefined&&!port?undefined:(input,branch)=>{
    if(input.attempt!==attempt)return undefined
    selected={seq:input.seq,branch}
    const waiting=carry
    if(!waiting||waiting.seq>input.seq)return undefined
    carry=undefined
    if(waiting.seq!==input.seq)return undefined
    // Compare definitions, never identically named independent trees. The core
    // still checks dependency keys and re-runs the destination's full admission.
    const held=waiting.receipt
    if(held&&port?.owns(held.request)){
     if(input.seq!==router.location().seq)port.finish(held.request,"Abandoned")
     else if(branch.includes(held.member)){
      port.bindAttempt(held.request,input.attempt)
      waiting.members.add(held.member)
     }else port.finish(held.request,"Rejected")
    }
    return branch.find(n=>waiting.members.has(n))?.id
   }).pipe(
   Stream.mapEffect(delivery=>Effect.gen(function*():Effect.fn.Return<Option.Option<SectionOutcome<L>>>{
    if(delivery.seq!==router.location().seq||delivery.attempt!==attempt)return Option.none()
    if("exit" in delivery)return publish(delivery.exit,delivery.seq,delivery.attempt)
    const s=delivery.snapshot,boundary=s.boundary
    if(boundary._tag==="Ready")hops=0
    if(boundary._tag!=="Failed")return publish({_tag:"Matched",snapshot:{...s,boundary}},delivery.seq,delivery.attempt)
    let issue=boundary.issue
    if(issue._tag==="Redirect"){
     const to=issue.to,host=router.routes
     const local=host.base()==="#"?to.startsWith("#")&&isLocalRedirect(to.slice(1)):isLocalRedirect(to)
     const target=local?host.parse(to):Option.none()
     const targetUrl=Option.map(target,route=>host.print(route))
     if(Option.isNone(targetUrl)||targetUrl.value===host.print(router.location().route)||++hops>8){
      issue=unavailable("Invalid or looping route redirect.")
     }else{
      const sequence=router.location().seq
      expectedReplacement={seq:sequence+1,url:targetUrl.value}
      const superseded=Deferred.makeUnsafe<void>()
      pendingDispatch=superseded
      // The host can suspend before writing the replacement. Release that
      // dispatch when history advances or an accepted refresh supersedes it.
      const locationAdvanced=router.changes.pipe(
       Stream.filter(location=>location.seq!==sequence),
       Stream.runHead,
       Effect.flatMap(Option.match({onNone:()=>Effect.never,onSome:()=>Effect.void}))
      )
      const dispatch=Effect.suspend(()=>router.location().seq===sequence&&delivery.attempt===attempt
       ?router.navigate(to,{replace:true})
       :Effect.void)
      const result=yield* Effect.raceAllFirst([dispatch,locationAdvanced,Deferred.await(superseded)]).pipe(
       Effect.ensuring(Effect.sync(()=>{if(pendingDispatch===superseded)pendingDispatch=undefined})))
      if(result===undefined||router.location().seq!==sequence||delivery.attempt!==attempt)return Option.none()
      expectedReplacement=undefined
      issue=unavailable(result==="blocked"?"Route redirect was blocked.":"Route redirect did not change location.")
     }
    }
    if(delivery.seq!==router.location().seq||delivery.attempt!==attempt)return Option.none()
    // Opaque random instance bits prevent different observers sharing a channel from
    // accidentally consuming each other's attempt. No URL, input or payload is encoded.
    const id=(yield* Random.nextInt).toString(36)+"."+(yield* Random.nextInt).toString(36)+"."+delivery.attempt.toString(36)
    const ticket:RetryTicket={_tag:"RouteRetry",id}
    issued={id,segment:boundary.segment,seq:delivery.seq}
    return publish({_tag:"Matched",snapshot:{...s,boundary:{...boundary,issue,retry:ticket}}},delivery.seq,delivery.attempt)
   })),Stream.filter(Option.isSome),Stream.map(o=>o.value))
 }))
}


/** A live state signal, not a transition log or a route cache. */
export interface SectionSession<L>{
 readonly changes:Stream.Stream<SectionOutcome<L>>
 readonly current:Effect.Effect<Option.Option<SectionOutcome<L>>>
}

/** Native ref-counted sharing. A read of current never starts a route, and
 * checks native history even before an asynchronous changes subscriber runs. */
export function shareSection<U extends Router.Routes,C extends RouteChoice<U["Type"]>,R2=never>(
 routes:U,select:(location:U["Type"])=>C,options?:ObserveOptions<R2>
):Effect.Effect<SectionSession<U["Type"]>,never,Scope.Scope|Router.Router|SelectedServices<C>|R2>
export function shareSection<U extends Router.Routes,R,R2=never>(
 routes:U,select:RouteSelector<U["Type"],R>,options?:ObserveOptions<R2>
):Effect.Effect<SectionSession<U["Type"]>,never,Scope.Scope|Router.Router|R|R2>
export function shareSection<U extends Router.Routes,R,R2=never>(
 routes:U,select:RouteSelector<U["Type"],R>,options:ObserveOptions<R2>={}
):Effect.Effect<SectionSession<U["Type"]>,never,Scope.Scope|Router.Router|R|R2> {
 return sharedSession(routes,select,options)
}

/** Opt-in completion for a command targeting an already observed visit. */
export interface RefreshableSectionSession<L> extends SectionSession<L>{readonly refresh:Refresh;readonly awaitVisit:AwaitVisit}
export function shareRefreshableSection<U extends Router.Routes,C extends RouteChoice<U["Type"]>,R2=never>(
 routes:U,select:(location:U["Type"])=>C,options?:ObserveOptions<R2>
):Effect.Effect<RefreshableSectionSession<U["Type"]>,never,Scope.Scope|Router.Router|SelectedServices<C>|R2>
export function shareRefreshableSection<U extends Router.Routes,R,R2=never>(
 routes:U,select:RouteSelector<U["Type"],R>,options?:ObserveOptions<R2>
):Effect.Effect<RefreshableSectionSession<U["Type"]>,never,Scope.Scope|Router.Router|R|R2>
export function shareRefreshableSection<U extends Router.Routes,R,R2=never>(
 routes:U,select:RouteSelector<U["Type"],R>,options:ObserveOptions<R2>={}
):Effect.Effect<RefreshableSectionSession<U["Type"]>,never,Scope.Scope|Router.Router|R|R2>{
 return Effect.suspend(()=>{
  const controller=makeReceiptController()
  return Effect.map(sharedSession(routes,select,options,controller),session=>({...session,refresh:controller.refresh,awaitVisit:controller.awaitVisit}))
 })
}
function sharedSession<U extends Router.Routes,R,R2>(
 routes:U,select:RouteSelector<U["Type"],R>,options:ObserveOptions<R2>,receipts?:ReceiptController
):Effect.Effect<SectionSession<U["Type"]>,never,Scope.Scope|Router.Router|R|R2>{
 return Effect.gen(function*(){
  type State=SectionOutcome<U["Type"]>
  const router=yield* Router.Router
  let last:State|undefined,seq=-1,attempt=-1,live:object|undefined,closed=false
  const source=Stream.unwrap(Effect.gen(function*(){
   const owner={};live=owner;last=undefined
   yield* Effect.addFinalizer(()=>Effect.sync(()=>{if(live===owner){live=undefined;last=undefined}}))
   return sectionSource(routes,select,options,{
    begin:(s,a)=>{if(live===owner){seq=s;attempt=a;last=undefined}},
    record:(v,s,a)=>{if(live===owner&&s===seq&&a===attempt)last=v}
   },receipts)
  }))
  const feed=yield* Stream.share(source,{capacity:1,strategy:"sliding",replay:1})
  yield* Effect.addFinalizer(()=>Effect.sync(()=>{closed=true;live=undefined;last=undefined}))
  // A detached stored value is never proof about the new native location,
  // including Back to exactly the same URL and same-location revalidation.
  const readLive=(value:State|undefined):State|undefined=>{
   const location=router.location()
   if(closed||live===undefined||location.seq!==seq||value!==last)return undefined
   // A fragment-only pop can change the native location without publishing or
   // advancing its sequence. Outside exposes that location to both live readers.
   return value?._tag==="Outside"&&value.location!==location?{_tag:"Outside",location}:value
  }
  return {current:Effect.sync(()=>Option.fromNullishOr(readLive(last))),
   changes:feed.pipe(Stream.map(readLive),Stream.filter((value):value is State=>value!==undefined))}
 })
}
