import { selectedLocation, selectedSegment } from "./selection.js"
import { ownFrame } from "./frames.js"
import { Cause, Clock, Context, Duration, Effect, Exit, Fiber, Layer, Option, Queue, Scope, Stream, type Tracer } from "effect"

import { unavailable, type Frame, type RouteIssue } from "./present.js"

// Static protocol property names may cross an independently bundled feature
// and host. Nothing about a route, frame, service, URL or admission lives in
// the symbol registry. Frame values still compare the exact definition object.
const output = Symbol("route output")
const prepare = Symbol.for("effect-ui-route-tree/internal/v1/prepare")
const providesLayer = Symbol.for("effect-ui-route-tree/internal/v1/provider")
declare const availableServices: unique symbol
declare const externalRequirements: unique symbol
const independentRead = Symbol.for("effect-ui-route-tree/internal/v1/independent")
type Prepared<R> = {readonly key:string; readonly load:(parent:unknown)=>Effect.Effect<unknown,RouteIssue,R|Scope.Scope>}

export interface Segment<L, A, R, Raw=R> {
  // Box the phantom: under ordinary strict TypeScript an optional never
  // property alone infers undefined, which is not an Effect service.
  readonly [externalRequirements]?: {readonly services:R}
  readonly id: string
  readonly parent: Erased<L, R> | undefined
  readonly key: (location: L) => string
  /** Internal erasure of a typed edge. Parent-data edges are always ordered. */
  readonly load: (location: L, parent: unknown) => Effect.Effect<unknown, RouteIssue, Raw | Scope.Scope>
  readonly beforeLoad?: (location: L, parent: unknown) => Effect.Effect<void, RouteIssue, Raw | Scope.Scope>
  readonly [prepare]?: (location:L)=>Prepared<Raw>
  readonly [providesLayer]?: true
  readonly [independentRead]?: true
  readonly [output]?: A
}
type Erased<L,R> = Segment<L,unknown,R,unknown>
type Executable<L,R> = Segment<L,unknown,R,R>
/** Evidence from one dispatch of an already-decoded location. The narrow
 * segment cannot be loaded later with another variant or matched value. */
export interface RouteSelection<out L,out R>{
 readonly [selectedLocation]:L
 readonly [selectedSegment]:Erased<never,R>
}
export type RouteChoice<L>=Erased<L,unknown>|RouteSelection<L,unknown>
/** Infer each case's external requirements before taking their union. This never exposes a provider's internal services. */
export type SelectedServices<C>=C extends RouteSelection<unknown,infer R>?R:C extends {readonly [externalRequirements]?:{readonly services:infer R}}?R:never
export type RouteSelector<L,R>=(location:L)=>Erased<L,R>|RouteSelection<L,R>

type Load<L,P,A,R> = (location:L, parent:P) => Effect.Effect<A,RouteIssue,R|Scope.Scope>

type Admission<L,P,R> = { readonly beforeLoad:(location:L, parent:P)=>Effect.Effect<void,RouteIssue,R|Scope.Scope> }

/** Immutable decoded URL data. Defaults and omitted optional values must be made explicit. */
export type LoaderDependencies = string | number | boolean | null |
  readonly LoaderDependencies[] | {readonly [key:string]:LoaderDependencies}

/** The loader owns a read-only snapshot, never the caller's mutable object. */
export type Captured<D> = [LoaderDependencies] extends [D]?LoaderDependencies:D extends string|number|boolean|null?D:{readonly [K in keyof D]:Captured<D[K]>}
// TypeScript intentionally does not infer string index signatures for open interface
// declarations. Check their *declared fields*, without inventing an index signature
// on the loader input. Keep methods/unknown visible to the final whole-union check.
type DeclaredData<T> = T extends LoaderDependencies ? T :
  T extends ((...args:never[])=>unknown)|(abstract new (...args:never[])=>unknown) ? T :
  T extends object ? keyof T extends never ? T : { [K in keyof T]: DeclaredData<T[K]> } : T
type CheckedDeps<D> = D & NoInfer<[DeclaredData<D>] extends [LoaderDependencies] ? unknown : never>
type Ownership = "snapshot"|undefined
type InputFor<D,O> = O extends "snapshot"?Captured<D>:D
function dependencyKey(input:unknown,owned=false):string {
  // Reference mode reads enumerable record values and array entries directly.
  // Snapshot mode requires data descriptors so the key captures values without invoking getters.
  const visiting=new Set<object>()
  function field(o:object,k:PropertyKey):unknown {
    const d=Object.getOwnPropertyDescriptor(o,k)
    if(!d?.enumerable||!("value" in d))throw new RouteConfigurationError("Route dependencies require own enumerable data fields")
    return d.value
  }
  function encode(x:unknown):string {
    if(x===null||typeof x==="string"||typeof x==="boolean")return JSON.stringify(x)
    if(typeof x==="number"&&Number.isFinite(x))return Object.is(x,-0)?"-0":JSON.stringify(x)
    if(typeof x!=="object")throw new RouteConfigurationError("Route dependencies must be finite JSON data")
    if(visiting.has(x))throw new RouteConfigurationError("Cyclic route dependencies")
    visiting.add(x)
    const proto=Object.getPrototypeOf(x)
    let result:string
    if(Array.isArray(x)){
      if(owned&&(proto!==Array.prototype||Reflect.ownKeys(x).length!==x.length+1))
        throw new RouteConfigurationError("Route dependency arrays must be plain and dense without extra fields")
      const parts:string[]=[]
      for(let i=0;i<x.length;i++)parts.push(encode(owned?field(x,i):x[i]))
      result="["+parts.join(",")+"]"
    }else{
      if(proto!==null&&proto!==Object.prototype)throw new RouteConfigurationError("Route dependencies must be plain records or arrays")
      if(owned){
        const keys=Reflect.ownKeys(x)
        if(!keys.every((k):k is string=>typeof k==="string"))throw new RouteConfigurationError("Route dependency fields must have string keys")
        result="{"+keys.sort().map(k=>JSON.stringify(k)+":"+encode(field(x,k))).join(",")+"}"
      }else{
        const record=x as {readonly [key:string]:unknown}
        result="{"+Object.keys(record).sort().map(k=>JSON.stringify(k)+":"+encode(record[k]!)).join(",")+"}"
      }
    }
    visiting.delete(x)
    return result
  }
  return encode(input)
}
function materialize<T>(key:string):Captured<T>{
  // Parse once on a cold/invalidated object read, never on a retained visit.
  // JSON.parse creates own "__proto__" data fields, not prototype mutations.
  const freeze=(x:unknown):unknown=>{
    if(x!==null&&typeof x==="object"){
      for(const v of Object.values(x))freeze(v)
      Object.freeze(x)
    }
    return x
  }
  return freeze(JSON.parse(key)) as Captured<T>
}

type ParentValue<L,P> = P extends Segment<L,infer A,unknown,unknown>?A:undefined
type ParentServices<L,P> = P extends Segment<L,unknown,infer R,unknown>?R:never

// Only a statically known provider ancestor discharges a service. The erased
// ordinary Segment remains compatible; no data value carries these services.
/** Opaque compile-time evidence of services supplied by an ancestor.
 * A nameable type lets a feature package emit its declarations without
 * exporting the private symbol or requiring consumers to annotate segments. */
export interface SegmentServices<S> {readonly [availableServices]:S}
type SuppliedBy<P> = P extends SegmentServices<infer S>?S:never
// Distribute over parent choices with the full candidate set held fixed.
// A descendant may rely only on services present on every possible chain.
type MissingFrom<P,Services> = P extends unknown?Exclude<Services,SuppliedBy<P>>:never
type Available<P> = Exclude<SuppliedBy<P>,MissingFrom<P,SuppliedBy<P>>>
type InheritedSegment<L,A,P,R,Adds=never> = Segment<L,A,ParentServices<L,P>|Exclude<R,Available<P>|Scope.Scope>,R> &
  SegmentServices<Available<P>|Adds>

// Admission and data identity are independent. The branch supplies both scopes.
type Named<Id extends string,T> = T & {readonly id:Id}
const projected = <L>() => <P extends Segment<L,unknown,unknown>|undefined,const D,A,R,G=never,const O extends Ownership=undefined,const Id extends string=string>(
    parent:P,id:Id,definition:{
      readonly ownership?:O
      readonly deps:(location:L)=>CheckedDeps<D>
      readonly load:Load<NoInfer<InputFor<D,O>>,ParentValue<L,P>,A,R>
      readonly beforeLoad?:(location:L,parent:ParentValue<L,P>)=>Effect.Effect<void,RouteIssue,G|Scope.Scope>
    }
  ):Named<Id,InheritedSegment<L,A,P,R|G>>=>{
    const project=(location:L)=>{
      const deps=definition.deps(location)
      const owned=definition.ownership==="snapshot",key=dependencyKey(deps,owned)
      if(!owned)return {key,load:(p:unknown)=>definition.load(deps as InputFor<D,O>,p as ParentValue<L,P>)}
      // Only the primitive, or the canonical bytes, cross an async boundary.
      const scalar=(deps!==null&&typeof deps==="object"?undefined:deps) as Captured<D>|undefined
      return {key,load:(p:unknown)=>definition.load((scalar===undefined?materialize<D>(key):scalar) as InputFor<D,O>,p as ParentValue<L,P>)}
    }
    const check=definition.beforeLoad
    return {id,parent,key:(l:L)=>dependencyKey(definition.deps(l),definition.ownership==="snapshot"),load:(l:L,p:unknown)=>definition.ownership==="snapshot"?project(l).load(p):definition.load(definition.deps(l) as InputFor<D,O>,p as ParentValue<L,P>),
      [prepare]:project,...(check&&{beforeLoad:(l:L,p:unknown)=>check(l,p as ParentValue<L,P>)})
    } as unknown as Named<Id,InheritedSegment<L,A,P,R|G>>
  }

// Retain the original explicit generic argument form for callers who use it.
// The inferred form additionally preserves a known provider ancestry.
type LegacyChild<L> = <P,PR,A,R,G=never,const Id extends string=string>(parent:Segment<L,P,PR>,id:Id,key:(location:L)=>string,load:Load<L,NoInfer<P>,A,R>,admission?:Admission<L,NoInfer<P>,G>)=>Named<Id,Segment<L,A,PR|Exclude<R|G,Scope.Scope>>>
function children<L>(){
  const child=<P extends Segment<L,unknown,unknown>,A,R,G=never,const Id extends string=string>(parent:P,id:Id,key:(location:L)=>string,load:Load<L,NoInfer<ParentValue<L,P>>,A,R>,admission?:Admission<L,NoInfer<ParentValue<L,P>>,G>):Named<Id,InheritedSegment<L,A,P,R|G>> =>
    ({ id, parent, key, load:(l:L,v:unknown)=>load(l,v as ParentValue<L,P>),
       ...(admission && {beforeLoad:(l:L,v:unknown)=>admission.beforeLoad(l,v as ParentValue<L,P>)}) }) as unknown as Named<Id,InheritedSegment<L,A,P,R|G>>
  return child as typeof child & LegacyChild<L>
}

export const define = <L>() => ({
  /** Select once per visit. Both structural identity and the loader use exactly that projection. */
  fromDeps: projected<L>(),
  /** Build a fresh route-owned Effect Layer after admission. Descendants may
   * use its services normally; the provider's public frame value stays void. */
  provide:<P extends Segment<L,unknown,unknown>|undefined,const D,S,R,G=never,const O extends Ownership=undefined,const Id extends string=string>(
    parent:P,id:Id,definition:{
      readonly ownership?:O
      readonly deps:(location:L)=>CheckedDeps<D>
      readonly layer:(deps:NoInfer<InputFor<D,O>>,parent:ParentValue<L,P>)=>Layer.Layer<S,RouteIssue,R>
      readonly beforeLoad?:(location:L,parent:ParentValue<L,P>)=>Effect.Effect<void,RouteIssue,G|Scope.Scope>
    }
  ):Named<Id,InheritedSegment<L,void,P,R|G,S>>=>{
    const built=projected<L>()<P,D,Context.Context<S>,R,G,O,Id>(parent,id,{deps:definition.deps,...(definition.ownership&&{ownership:definition.ownership}),
      load:(key,p)=>Layer.build(Layer.fresh(definition.layer(key,p))),
      ...(definition.beforeLoad&&{beforeLoad:definition.beforeLoad})})
    return {...built,[providesLayer]:true} as unknown as Named<Id,InheritedSegment<L,void,P,R|G,S>>
  },
  /** Opt in to independent critical reads. An ordered edge or another admission check
   * is a barrier. No parent value is available to this read or its optional check. */
  independent: <P extends Segment<L,unknown,unknown>|undefined,const D,A,R,G=never,const O extends Ownership=undefined,const Id extends string=string>(
    parent:P,id:Id,definition:{
      readonly ownership?:O
      readonly deps:(location:L)=>CheckedDeps<D>
      readonly load:(deps:NoInfer<InputFor<D,O>>)=>Effect.Effect<A,RouteIssue,R|Scope.Scope>
      readonly beforeLoad?:(location:L)=>Effect.Effect<void,RouteIssue,G|Scope.Scope>
    }
  ):Named<Id,InheritedSegment<L,A,P,R|G>>=>({
    ...projected<L>()<P,D,A,R,G,O,Id>(parent,id,definition),[independentRead]:true
  }),
  root: <A,R,G=never,const Id extends string=string>(id:Id,key:(location:L)=>string,load:Load<L,undefined,A,R>,admission?:Admission<L,undefined,G>):Named<Id,Segment<L,A,Exclude<R|G,Scope.Scope>>> =>
    ({ id, parent:undefined, key, load:(l)=>load(l,undefined),
       ...(admission && {beforeLoad:(l:L)=>admission.beforeLoad(l,undefined)}) }) as Named<Id,Segment<L,A,Exclude<R|G,Scope.Scope>>>,
  child:children<L>()
})

export type Boundary =
  | {readonly _tag:"Ready"}
  | {readonly _tag:"Pending";readonly segment:string;readonly indicator?:"waiting"|"shown"}
  | {readonly _tag:"Failed";readonly segment:string;readonly issue:RouteIssue}
export interface Snapshot<L> {
  readonly location:L
  /** Only admitted frames from the active branch, including retained ancestors. */
  readonly frames:readonly Frame[]
  readonly boundary:Boundary
}
type Live<L,R> = {readonly node:Erased<L,R>;readonly frame:Frame;readonly scope:Scope.Closeable;readonly services?:Context.Context<never>|undefined}
const inBranch=<A,E,R>(task:Effect.Effect<A,E,R>,services:Context.Context<never>|undefined):Effect.Effect<A,E,R>=>
  services?Effect.provideContext(task,services):task

// Guards and loaders (including independent critical reads) can borrow an
// admitted parent's resources. Retirement must join their pending cleanup.
const awaitBorrowedWork=<A,E,R>(work:Effect.Effect<Exit.Exit<A,E>,never,R>,scope:Scope.Scope|undefined):Effect.Effect<Exit.Exit<A,E>,never,R>=>
 scope===undefined?work:Effect.acquireUseRelease(
  Effect.forkIn(work,scope,{startImmediately:true,uninterruptible:false}),
  fiber=>Fiber.await(fiber).pipe(Effect.map(exit=>Exit.isSuccess(exit)?exit.value:Exit.failCause(exit.cause))),
  Fiber.interrupt)

/** @internal Only for scopes the driver is explicitly retiring, never whole-app failure handling. */
export const closeRetiredScope=<A,E>(scope:Scope.Closeable,exit:Exit.Exit<A,E>):Effect.Effect<void>=>
 Scope.close(scope,exit).pipe(Effect.catchCause(cause=>{
  if(!Cause.hasDies(cause))return Effect.failCause(cause)
  // Keep the actual Cause in the host's Effect logger, out of snapshots/traces.
  const log=Effect.logError("Route resource finalizer defect",cause)
  return Cause.hasInterrupts(cause)?log.pipe(Effect.andThen(Effect.failCause(cause))):log
 }))

/** Preserve the verdict separately from disposal of this guard's own scope.
 * Effect.scoped correctly combines cleanup and use failures as defects; the
 * router also needs the already-decided domain outcome and a private report.
 */
const scopedGuard=<R>(work:Effect.Effect<void,RouteIssue,R>)=>
 Effect.uninterruptibleMask(restore=>Effect.gen(function*(){
  const scope=yield* Scope.make()
  const verdict=yield* Effect.exit(restore(Scope.provide(work,scope)))
  const closed=yield* Effect.exit(Scope.close(scope,verdict))
  if(Exit.isFailure(closed)){
   const defect=Cause.hasDies(closed.cause)
   if(defect)yield* Effect.logError("Route guard finalizer defect",closed.cause)
   if(!defect||Cause.hasInterrupts(closed.cause))return yield* Effect.failCause(closed.cause)
   // A successful check with incomplete teardown must not start a loader.
   if(Exit.isSuccess(verdict))return yield* Effect.fail(unavailable("Route failed unexpectedly."))
  }
  if(Exit.isFailure(verdict))return yield* Effect.failCause(verdict.cause)
 }))

/** An authoring defect, not a recoverable RouteIssue. The literal tag also
 * works for trusted errors from an independently bundled feature. */
export class RouteConfigurationError extends Error {
  get _tag(): "RouteConfigurationError" { return "RouteConfigurationError" }
  constructor(message?:string,options?:ErrorOptions) {
    super(message,options)
    // Like native Error.name: mutable, non-enumerable, no diagnostic DTO.
    Object.defineProperty(this,"name",{value:"RouteConfigurationError",writable:true,configurable:true})
  }
}
function lineage<L,R>(leaf:Erased<L,R>):readonly Executable<L,R>[] {
  const result:Erased<L,R>[]=[]
  const names=new Set<string>()
  for(let cursor:Erased<L,R>|undefined=leaf;cursor;cursor=cursor.parent) {
    if(!cursor.id||names.has(cursor.id))throw new RouteConfigurationError("Empty or repeated route ID: "+cursor.id)
    result.unshift(cursor)
    names.add(cursor.id)
  }
  // Every execution in this internal linearization uses inBranch with its
  // admitted prefix. Raw requirements may include ancestor services; only
  // that driver, never a standalone caller, gets to erase them.
  return result as readonly Executable<L,R>[]
}

// Keep sensitive success values and error Causes out of an observer's span.end
// payload as well as its attributes. Underlying work still inherits the span.
function traced<A,E,R>(name:"route.attempt"|"route.guard"|"route.load",attrs:Record<string,unknown>,
 task:Effect.Effect<A,E,R>,finish?:(s:Tracer.Span,exit:Exit.Exit<unknown,unknown>)=>void):Effect.Effect<A,E,R>{
 return Effect.acquireUseRelease(Effect.makeSpan(name,{attributes:attrs}),
  span=>Effect.withParentSpan(task,span,{captureStackTrace:false}),
  (span,exit)=>Effect.map(Clock.currentTimeNanos,t=>{
   if(finish)finish(span,exit)
   else span.attribute("route.outcome",Exit.isSuccess(exit)?"success":Cause.hasInterruptsOnly(exit.cause)?"interrupted":"failed")
   span.end(t,Exit.void)
  }))
}

export interface ResolveOptions {
 /** Delay only a visual cue. Pending withdrawal is immediate and Ready is never held. */
 readonly pendingAfter?:Duration.Input
 /** Opt in to standard Effect spans with structural attributes only. */
 readonly trace?:boolean
 /** Default: emit the nearest admitted prefix at each pending boundary. */
 readonly pending?: "progressive" | "first"
}

/**
 * Each subscriber owns one branch; no cross-navigation cache or mutable global.
 * switchMap interrupts abandoned loads. Scope keeps completed prefix frames
 * alive until they no longer match and disposes the stack inside-out.
 */
export function resolve<L,E,R0,C extends RouteChoice<L>>(
  locations:Stream.Stream<L,E,R0>,
  select:(location:L)=>C,
  options?:ResolveOptions
):Stream.Stream<Snapshot<L>,E,R0|SelectedServices<C>>
export function resolve<L,E,R0,R>(
  locations:Stream.Stream<L,E,R0>,
  select:RouteSelector<L,R>,
  options?:ResolveOptions
):Stream.Stream<Snapshot<L>,E,R0|R>
export function resolve<L,E,R0,R>(
  locations:Stream.Stream<L,E,R0>,
  select:RouteSelector<L,R>,
  options:ResolveOptions={}
):Stream.Stream<Snapshot<L>,E,R0|R> {
 return resolveRequests(locations.pipe(Stream.map(location=>({location}))),select,options)
}
export interface RouteRequest<L> {
 readonly location:L
 /** Explicit revalidation discards this segment and its descendants only. */
 readonly invalidateFrom?: string
}
export function resolveRequests<L,E,R0,C extends RouteChoice<L>>(
  requests:Stream.Stream<RouteRequest<L>,E,R0>,
  select:(location:L)=>C,
  options?:ResolveOptions
):Stream.Stream<Snapshot<L>,E,R0|SelectedServices<C>>
export function resolveRequests<L,E,R0,R>(
  requests:Stream.Stream<RouteRequest<L>,E,R0>,
  select:RouteSelector<L,R>,
  options?:ResolveOptions
):Stream.Stream<Snapshot<L>,E,R0|R>
export function resolveRequests<L,E,R0,R>(
  requests:Stream.Stream<RouteRequest<L>,E,R0>,
  select:RouteSelector<L,R>,
  options:ResolveOptions={}
):Stream.Stream<Snapshot<L>,E,R0|R> {
 const visits=requests.pipe(Stream.map(({location,invalidateFrom})=>
  invalidateFrom===undefined?{location}:{location,invalidateFrom}))
 return resolveLifecycle<L,E,R0,R,never,RouteRequest<L>,Snapshot<L>>(visits,select,options,s=>s)
}

/** Internal branch driver. An exit is a real transition in the same cancellation domain. */
export function resolveLifecycle<L,E,R0,R,Outside,Input extends RouteRequest<L>,Output>(
  requests:Stream.Stream<Input|{readonly outside:Outside},E,R0>,
  select:RouteSelector<L,R>,
  options:ResolveOptions,
  project:(snapshot:Snapshot<L>,request:Input)=>Output,
 // Internal host adapter hook: reuse the exact selected lineage, before reads
 // or guards start. This is not an admission signal or public event stream.
 selected?:(request:Input,branch:readonly {readonly id:string}[])=>string|undefined
):Stream.Stream<Output|Outside,E,R0|R> {
 return Stream.unwrap(Effect.gen(function*(){
  const owner=yield* Effect.scope
  const delay=options.pendingAfter===undefined?undefined:Duration.fromInputUnsafe(options.pendingAfter)
  if(delay&&(!Duration.isFinite(delay)||Duration.toMillis(delay)<0))throw new RouteConfigurationError("Expected a finite nonnegative pending delay")
  const wait=delay&&!Duration.isZero(delay)?delay:undefined
  let active:Live<L,R>[]=[]
  const known=new Map<string,Erased<L,R>>()
  const branches=new WeakMap<Erased<L,R>,readonly Executable<L,R>[]>()
  let epoch=0
   const retireFrom=(i:number)=>Effect.uninterruptible(Effect.suspend(()=>
    Effect.forEach(active.splice(i).reverse(),x=>closeRetiredScope(x.scope,Exit.void),{discard:true})))
  const inputs=requests.pipe(Stream.map(input=>({...input,epoch:++epoch})))
  return inputs.pipe(Stream.switchMap(input=>Stream.callback<Output|Outside,never,R>(queue=>{
   let disposition="abandoned",retained=0
   let reuseStop:"unloaded"|"definition"|"data-key"|"invalidate"|"retained"|undefined
   const drive=Effect.gen(function*(){
   if("outside" in input){
    yield* Effect.uninterruptible(Effect.gen(function*(){
     if(input.epoch===epoch){disposition="outside";Queue.offerUnsafe(queue,input.outside)}
     if(active.length)yield* retireFrom(0)
    }))
    return
   }
   const {location,epoch:mine}=input
   const choice=select(location)
   // atRoute only accepts a segment that can consume its paired input. Keep the
   // original definition (and its identity) and use it only with that same input.
   if(selectedLocation in choice&&!Object.is(choice[selectedLocation],location))
    return yield* Effect.die(new RouteConfigurationError("Selection belongs to a different route location"))
   const leaf:Erased<L,R>=selectedLocation in choice?choice[selectedSegment] as Erased<L,R>:choice
   let branch=branches.get(leaf)
   if(branch===undefined){
    branch=lineage(leaf)
    for(const node of branch){
     const existing=known.get(node.id)
     if(existing&&existing!==node)return yield* Effect.die(new RouteConfigurationError("Route ID used by two definitions: "+node.id))
     known.set(node.id,node)
    }
    branches.set(leaf,branch)
   }
   const invalid=selected?.(input,branch)??input.invalidateFrom
   const plans=branch.map(n=>n[prepare]?.(location)??n.key(location))
   const keyOf=(i:number)=>{const p=plans[i]!;return typeof p==="string"?p:p.key}
   let common=0
   while(common<branch.length&&branch[common]?.id!==invalid&&active[common]?.node===branch[common]&&active[common]?.frame.key===keyOf(common))common++
   retained=common
   if(options.trace){
    // Why the structural prefix comparison ended, not why admission succeeded.
    // Do not inspect another key, export labels/keys, or allocate a trace record.
    const previous=active[common],next=branch[common]
    reuseStop=next===undefined?"retained":previous===undefined?"unloaded":
     previous.node!==next?"definition":next.id===invalid?"invalidate":"data-key"
   }
   // Frames may stay alive across visits, but only the newly admitted prefix is visible.
   // A shared reader or the delayed shown notification may receive this same
   // list. Only the producer-owned envelope is readonly, never user data.
   const frameList=(visible:number):readonly Frame[]=>
    Object.freeze(active.slice(0,visible).map(s=>s.frame))
   const publish=(boundary:Boundary,visible=active.length)=>Effect.sync(()=>{
    if(mine===epoch){
     if(boundary._tag==="Failed")disposition="failed"
     else if(boundary._tag==="Ready")disposition="ready"
     Queue.offerUnsafe(queue,project({location,frames:frameList(visible),boundary},input))
    }
   })
   let emit:(boundary:Boundary,visible?:number)=>Effect.Effect<void,never,Scope.Scope>=publish
   if(wait){
    let started=false,shown=false,latest:(()=>void)|undefined
    emit=(boundary,visible=active.length)=>{
     if(boundary._tag!=="Pending"){latest=undefined;return publish(boundary,visible)}
     return Effect.gen(function*(){
      if(mine!==epoch)return
      // Capture the *admitted* prefix now. Never rebuild delayed UI from mutable
      // live frames or preserve a previously authorized view during a new check.
      const frames=frameList(visible)
      const post=(indicator:"waiting"|"shown")=>{
       if(mine===epoch)Queue.offerUnsafe(queue,project({location,frames,boundary:{...boundary,indicator}},input))
      }
      latest=()=>post("shown")
      post(shown?"shown":"waiting")
      if(!started){
       started=true
       yield* Effect.forkScoped(Effect.sleep(wait).pipe(Effect.andThen(Effect.sync(()=>{shown=true;latest?.()}))),{startImmediately:true})
      }
     })
    }
   }
   const fail=(cause:Cause.Cause<RouteIssue>,id:string)=>Effect.gen(function*(){
    if(mine!==epoch)return
    // The active operation can end with an interruption of its own (including
    // joining an interrupted dependency). Do not strand the still-owned route.
    // An abandoned epoch cannot emit; closing the subscriber cancels the lane.
    if(Cause.hasInterruptsOnly(cause)){
     yield* emit({_tag:"Failed",segment:id,issue:unavailable("Route read was interrupted.")})
     return
    }
    const issue=Cause.findErrorOption(cause)
    if(Option.isNone(issue))yield* Effect.logError("Route lifecycle defect",cause)
    yield* emit({_tag:"Failed",segment:id,issue:Option.getOrElse(issue,()=>unavailable("Route failed unexpectedly."))})
   })
   let first=0
   while(first<common&&!branch[first]!.beforeLoad)first++
   if(first<branch.length)yield* emit({_tag:"Pending",segment:branch[first]!.id},first)
   else if(common<active.length){
    // The destination is the already-admitted prefix, not the departing
    // child. Withdrawal must not wait for asynchronous scope disposal.
    // Ready still means that the retired scopes have actually finished.
    yield* emit({_tag:"Pending",segment:branch[common-1]!.id},common)
   }
   if(common<active.length)yield* retireFrom(common)
   for(let i=first;i<branch.length;i++){
    const node=branch[i]!, key=keyOf(i), plan=plans[i]!, check=node.beforeLoad
    if(i<common&&!check)continue
    if(i!==first&&options.pending!=="first")yield* emit({_tag:"Pending",segment:node.id},i)
    const prefix=active[i-1],parent=prefix?.frame.value,services=prefix?.services
    if(check){
     const checkEffect=inBranch(scopedGuard(Effect.suspend(()=>check(location,parent))),services)
     const verdict=yield* awaitBorrowedWork(
      Effect.exit(options.trace?traced("route.guard",{"route.depth":i},checkEffect):checkEffect),prefix?.scope)
     if(Exit.isFailure(verdict)){
      if(mine===epoch){
       yield* retireFrom(i)
       yield* fail(verdict.cause,node.id)
      }
      return
     }
     if(mine!==epoch)return
    }
    if(i<common)continue
    // A run of adjacent opt-ins starts only after the admitted/loaded prefix. A
    // later check starts a new run: never speculate through a policy decision.
    let end=i+1
    if(node[independentRead]){
     while(end<branch.length&&branch[end]![independentRead]&&!branch[end]!.beforeLoad)end++
    }
    if(end>i+1){
     const group=branch.slice(i,end),start=i
     const groupWork=Effect.exit(Effect.scoped(Effect.gen(function*(){
      // On error or interruption, provisional segment scopes die with this
      // transaction; only a fully successful critical group transfers ownership.
      const leases=yield* Effect.forEach(group,()=>Effect.acquireRelease(
       Effect.map(Scope.fork(owner),scope=>({scope,committed:false})),
       (lease,exit)=>lease.committed?Effect.void:closeRetiredScope(lease.scope,exit)))
      const values=yield* Effect.forEach(group,(part,j)=>{
       const p=plans[start+j]!
       const work=inBranch(Effect.suspend(()=>typeof p==="string"?part.load(location,undefined):p.load(undefined)).pipe(Scope.provide(leases[j]!.scope)),services)
       return (options.trace?traced("route.load",{"route.depth":start+j,"route.group":group.length},work):work).pipe(
        Effect.catchCause(cause=>Effect.fail({id:part.id,cause})))
      },{concurrency:"unbounded"})
      if(mine!==epoch)return
      for(let j=0;j<group.length;j++){
       const part=group[j]!,lease=leases[j]!
       active.push({node:part,scope:lease.scope,services,frame:ownFrame(part,keyOf(start+j),values[j])})
       lease.committed=true
      }
     })))
     const outcome=yield* awaitBorrowedWork(groupWork,prefix?.scope)
     if(Exit.isFailure(outcome)){
      const failed=Cause.findErrorOption(outcome.cause)
      if(Option.isSome(failed))yield* fail(failed.value.cause,failed.value.id)
      else yield* fail(Cause.map(outcome.cause,f=>unavailable("Unexpected critical group failure at "+f.id)),node.id)
      return
     }
     if(mine!==epoch)return
     i=end-1
     continue
    }
    const loadFrame=Effect.uninterruptibleMask(restore=>Effect.gen(function*(){
     const scope=yield* Scope.fork(owner)
     const work=inBranch(Effect.suspend(()=>typeof plan==="string"?node.load(location,parent):plan.load(parent)).pipe(Scope.provide(scope)),services)
     const outcome=yield* Effect.exit(restore(options.trace?traced("route.load",{"route.depth":i,"route.group":1},work):work))
     if(Exit.isSuccess(outcome)&&mine===epoch){
      if(node[providesLayer]){
       // Only our provider constructor sets this flag, and Layer.build returns
       // a Context. Keep it off public frames, DTOs and tracing attributes.
       const own=outcome.value as Context.Context<never>
       active.push({node,scope,services:services?Context.merge(services,own):own,frame:ownFrame(node,key,undefined)})
      }else active.push({node,scope,services,frame:ownFrame(node,key,outcome.value)})
     }else yield* closeRetiredScope(scope,outcome)
     return outcome
    }))
    const result=yield* awaitBorrowedWork(loadFrame,prefix?.scope)
    if(Exit.isFailure(result)){yield* fail(result.cause,node.id);return}
    if(mine!==epoch)return
   }
   yield* emit({_tag:"Ready"})
  })
   const attempt=options.trace?traced("route.attempt",{"route.trigger":"outside" in input?"outside":input.invalidateFrom!==undefined?"invalidate":"visit"},drive,(span,exit)=>{
    span.attribute("route.retained",retained)
    if(reuseStop!==undefined)span.attribute("route.reuse-stop",reuseStop)
    span.attribute("route.outcome",Exit.isFailure(exit)&&!Cause.hasInterruptsOnly(exit.cause)?"defect":disposition)
   }):drive
   return attempt.pipe(Effect.onExit(exit=>Effect.sync(()=>{
   // A configuration defect must not turn into a successfully empty stream.
   if(Exit.isSuccess(exit))Queue.endUnsafe(queue)
   else Queue.failCauseUnsafe(queue,exit.cause)
  }))) }),{bufferSize:1}))
 }))
}
