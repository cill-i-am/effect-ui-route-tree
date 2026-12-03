import { Deferred, Duration, Effect, Option, Queue, Stream } from "effect"
import {makeVisitWait,type AwaitVisit} from "./visit.js"
import type { RevalidationInput } from "./effect-ui.js"

// Arrays are a vocabulary of affected feature IDs, never RetryTickets. A hole
// is not a valid id; accept ordinary readonly/foreign-realm arrays.
export function isTargetList(input:unknown):input is readonly string[]{
 if(!Array.isArray(input)||!input.length)return false
 for(const id of input)if(typeof id!=="string")return false
 return true
}

/** Terminal route disposition, not a DOM paint, DTO, access decision or mutation result. */
export type RefreshReceipt = "Ready" | "Failed" | "Abandoned" | "Rejected" | "TimedOut"
export interface ReceiptRequest {
 readonly command:RevalidationInput
 readonly seq:number
 readonly done:Deferred.Deferred<RefreshReceipt>
 attempt?:number
}
export type Refresh = (command:RevalidationInput,options:{readonly timeout:Duration.Input})=>Effect.Effect<RefreshReceipt>

// One bounded wait belonging to one real observer lifetime. No observer is started
// by a caller. Native route IO stays with its owner even if the caller goes away.
export const makeReceiptController=()=>{
 let wait:AwaitVisit|undefined
 const awaitVisit:AwaitVisit=(seq,opts)=>Effect.suspend(()=>wait?.(seq,opts)??Effect.succeed("Inactive" as const))
 let request:Refresh|undefined
 const refresh:Refresh=(command,opts)=>Effect.suspend(()=>request?.(command,opts)??Effect.succeed("Rejected" as const))
 const connect=(seq:()=>number)=>Effect.gen(function*(){
  // A still-live waiter on the current visit is checked before enqueue.
  const queue=yield* Queue.sliding<ReceiptRequest>(1)
  const visits=makeVisitWait(seq);wait=visits.awaitVisit
  let active:ReceiptRequest|undefined
  const finish=(r:ReceiptRequest|undefined,result:RefreshReceipt)=>{
   if(r===undefined||r!==active)return
   active=undefined;Deferred.doneUnsafe(r.done,Effect.succeed(result))
  }
  const bindAttempt=(r:ReceiptRequest,version:number)=>{if(r===active)r.attempt=version}
  const send:Refresh=(command,opts)=>Effect.suspend(()=>{
   let owned:RevalidationInput
   if(typeof command==="string")owned=command
   else if(isTargetList(command))owned=[...command]
   else{
    const id=command?._tag==="RouteRetry"?command.id:undefined
    if(typeof id!=="string")return Effect.succeed("Rejected" as const)
    owned={_tag:"RouteRetry",id}
   }
   const parsed=opts&&Duration.fromInput(opts.timeout)
   if(!parsed||Option.isNone(parsed))return Effect.succeed("Rejected" as const)
   const time=parsed.value
   if(!Duration.isFinite(time)||Duration.toMillis(time)<0)return Effect.succeed("Rejected" as const)
   const sequence=seq(),prior=active
   if(prior?.seq===sequence)return Effect.succeed("Rejected" as const)
   if(Duration.isZero(time))return Effect.succeed("TimedOut" as const)
   // The submitted message belongs to this receipt, not its editable producer.
   const r:ReceiptRequest={command:owned,seq:sequence,done:Deferred.makeUnsafe()};active=r
   const offered=Queue.offerUnsafe(queue,r)
   // Reserve the new request before waking the abandoned caller, which may reenter.
   if(prior)Deferred.doneUnsafe(prior.done,Effect.succeed("Abandoned"))
   if(!offered){finish(r,"Rejected");return Effect.succeed("Rejected" as const)}
   return Deferred.await(r.done).pipe(Effect.timeoutOption(time),Effect.map(o=>Option.getOrElse(o,()=>"TimedOut" as const)),
    // Caller ownership and route IO ownership are different. Release this
    // reservation on departure; only a later accepted command supersedes IO.
    Effect.ensuring(Effect.sync(()=>finish(r,"Abandoned"))))
  })
  request=send
  yield* Effect.addFinalizer(()=>Effect.sync(()=>{
   // A visit waiter can resume synchronously and submit another command.
   // Detach both entry points before completing any caller on this port.
   if(wait===visits.awaitVisit)wait=undefined
   if(request===send)request=undefined
   visits.close()
   finish(active,"Abandoned");Queue.shutdownUnsafe(queue)
  }))
  return {requests:Stream.fromQueue(queue),owns:(r:ReceiptRequest)=>active===r,finish,bindAttempt,
   begin:(s:number,version:number,r:ReceiptRequest|undefined)=>{
    visits.begin(s,version)
    if(r&&r===active){bindAttempt(r,version);return}
    if(active&&(active.attempt!==undefined||active.seq!==s))finish(active,"Abandoned")
   },
   outside:(s:number,version:number)=>visits.end(s,version,"Outside"),
   terminal:(s:number,version:number,result:"Ready"|"Failed")=>{
    // A terminal visit waiter may submit the next refresh synchronously.
    // Retire this reservation first, then record the visit outcome before
    // waking the original receipt caller.
    const completed=active?.seq===s&&active.attempt===version?active:undefined
    if(completed)active=undefined
    visits.end(s,version,result)
    if(completed)Deferred.doneUnsafe(completed.done,Effect.succeed(result))
   }}
 })
 return {refresh,awaitVisit,connect}
}
export type ReceiptController=ReturnType<typeof makeReceiptController>
