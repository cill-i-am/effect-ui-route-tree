import type { RouteIssue } from "./present.js"
import { Duration, Effect, Exit, Option, Pull, Scope, Stream } from "effect"
import { closeRetiredScope, resolve, type RouteChoice, type SelectedServices, type RouteSelector, type Snapshot } from "./core.js"

export type RouteResult<L> =
 | {readonly _tag:"Ready";readonly snapshot:Snapshot<L>&{readonly boundary:{readonly _tag:"Ready"}}}
 | (RouteIssue & {readonly segment:string})
 | {readonly _tag:"TimedOut"}

export interface RequestOptions {
 readonly timeout:Duration.Input
 readonly trace?:boolean
}

/**
 * Resolve one host-decoded location in the caller's Scope. A Ready result
 * can use route resources until that owner closes. Failures and timeout retire
 * partial work before returning. Use a fresh request Scope, never global state.
 */
export function acquireRouteResult<L,C extends RouteChoice<L>>(
 location:L,select:(location:L)=>C,options:RequestOptions
):Effect.Effect<RouteResult<L>,never,SelectedServices<C>|Scope.Scope>
export function acquireRouteResult<L,R>(
 location:L,select:RouteSelector<L,R>,options:RequestOptions
):Effect.Effect<RouteResult<L>,never,R|Scope.Scope>
export function acquireRouteResult<L,R>(
 location:L,select:RouteSelector<L,R>,options:RequestOptions
):Effect.Effect<RouteResult<L>,never,R|Scope.Scope> {
 return Effect.gen(function*(){
  const budget=Duration.fromInputUnsafe(options.timeout)
  // A spent remaining request budget is already terminal. Racing a zero
  // timer against a pull still runs its synchronous guard/acquisition prefix.
  if(Duration.isLessThanOrEqualTo(budget,Duration.zero))return {_tag:"TimedOut" as const}
  const branch=yield* Scope.fork(yield* Effect.scope)
  const read=Effect.gen(function*():Effect.fn.Return<RouteResult<L>,never,R|Scope.Scope>{
   const terminal=resolve(Stream.succeed(location),select,{pending:"first",trace:options.trace===true}).pipe(
    Stream.filter(s=>s.boundary._tag!=="Pending")
   )
   // Keep the pull in the forked scope. runHead would retire the branch before its consumer.
   const pull=yield* Stream.toPull(terminal)
   const next=yield* pull.pipe(Pull.catchDone(()=>Effect.die(new Error("Route stream ended without a terminal snapshot"))),Effect.timeoutOption(budget))
   if(Option.isNone(next))return {_tag:"TimedOut"}
   const s=next.value[0]
   if(s.boundary._tag==="Failed"){
    const {issue,segment}=s.boundary,result={...issue,segment}
    // JS spread copies only enumerable own properties. Native Error.message,
    // Effect TaggedError and prototype getters still satisfy RouteIssue. Read
    // only missing required fields; preserve existing enumerable extensions,
    // never enumerate a prototype, and never newly copy a stack or cause.
    if(!Object.hasOwn(result,"_tag"))Object.assign(result,{_tag:issue._tag})
    const detail=result._tag==="Redirect"?"to":"message"
    if(!Object.hasOwn(result,detail))Object.assign(result,{[detail]:Reflect.get(issue,detail)})
    return result
   }
   if(s.boundary._tag!=="Ready")return yield* Effect.die(new Error("Expected a terminal route boundary"))
   return {_tag:"Ready",snapshot:{...s,boundary:s.boundary}}
  })
  return yield* read.pipe(Scope.provide(branch),Effect.onExit(exit=>
   Exit.isSuccess(exit)&&exit.value._tag==="Ready"?Effect.void:closeRetiredScope(branch,exit)))
 })
}

/** Short-lived bracket for complete rendering inside the callback, not a streaming body that escapes it. */
export function withRouteResult<L,C extends RouteChoice<L>,A,E,R2>(
 location:L,select:(location:L)=>C,options:RequestOptions,
 use:(result:RouteResult<L>)=>Effect.Effect<A,E,R2>
):Effect.Effect<A,E,Exclude<SelectedServices<C>|R2,Scope.Scope>>
export function withRouteResult<L,R,A,E,R2>(
 location:L,select:RouteSelector<L,R>,options:RequestOptions,
 use:(result:RouteResult<L>)=>Effect.Effect<A,E,R2>
):Effect.Effect<A,E,Exclude<R|R2,Scope.Scope>>
export function withRouteResult<L,R,A,E,R2>(
 location:L,select:RouteSelector<L,R>,options:RequestOptions,
 use:(result:RouteResult<L>)=>Effect.Effect<A,E,R2>
):Effect.Effect<A,E,Exclude<R|R2,Scope.Scope>> {
 return Effect.scoped(Effect.flatMap(acquireRouteResult(location,select,options),use))
}
