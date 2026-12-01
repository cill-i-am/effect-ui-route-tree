import {Deferred,Duration,Effect,Option} from "effect"

/** Passive disposition of one native visit and its selected attempt, never a DOM paint or access proof. */
export type VisitOutcome="Ready"|"Failed"|"Outside"|"Inactive"|"Abandoned"|"TimedOut"|"Rejected"
export type AwaitVisit=(sequence:number,options:{readonly timeout:Duration.Input})=>Effect.Effect<VisitOutcome>
type End="Ready"|"Failed"|"Outside"
interface Cell {seq:number;version:number|undefined;users:number;done:Deferred.Deferred<VisitOutcome>}

// Lives only inside the real section observer. No subscription, IO, retained route data or queue.
export const makeVisitWait=(native:()=>number)=>{
 let seq=-1,version=-1,outcome:End|undefined,cell:Cell|undefined
 const stop=(result:VisitOutcome)=>{if(cell){const c=cell;cell=undefined;Deferred.doneUnsafe(c.done,Effect.succeed(result))}}
 const awaitVisit:AwaitVisit=(s,o)=>Effect.suspend(()=>{
  const time=o&&Duration.fromInput(o.timeout)
  if(!Number.isSafeInteger(s)||s<0||!time||Option.isNone(time)||!Duration.isFinite(time.value)||Duration.toMillis(time.value)<0)return Effect.succeed("Rejected" as const)
  if(s!==native())return Effect.succeed("Abandoned" as const)
  if(s===seq&&outcome!==undefined)return Effect.succeed(outcome)
  if(Duration.isZero(time.value))return Effect.succeed("TimedOut" as const)
  if(cell?.seq!==s)stop("Abandoned")
  const c=cell??={seq:s,version:s===seq?version:undefined,users:0,done:Deferred.makeUnsafe()}
  c.users++
  return Deferred.await(c.done).pipe(Effect.timeoutOption(time.value),Effect.map(v=>Option.getOrElse(v,()=>"TimedOut" as const)),
   Effect.ensuring(Effect.sync(()=>{if(--c.users===0&&cell===c)cell=undefined})))
 })
 return {awaitVisit,close:()=>stop("Abandoned"),
  begin:(s:number,v:number)=>{
   // Completing the old Deferred can synchronously register a waiter for this visit.
   seq=s;version=v;outcome=undefined
   if(cell){if(cell.seq!==s||cell.version!==undefined&&cell.version!==v)stop("Abandoned");else cell.version=v}
  },
  end:(s:number,v:number,result:End)=>{
   if(s!==seq||s!==native()||v!==version)return
   outcome=result;if(cell?.seq===s&&cell.version===v)stop(result)
  }}
}
