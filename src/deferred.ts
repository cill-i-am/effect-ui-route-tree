import { Effect, Fiber, Scope, Stream, SubscriptionRef } from "effect"
import { AsyncResult } from "effect/reactivity"

/** One noncritical read owned by the segment that started it. Multiple views share its outcome. */
export interface DeferredData<A,E> {
  readonly await: Effect.Effect<A,E>
  readonly current: Effect.Effect<AsyncResult.AsyncResult<A,E>>
  /** Current state followed by live settlement; scope retirement ends the stream silently. */
  readonly changes: Stream.Stream<AsyncResult.AsyncResult<A,E>>
}

/** Call inside an admitted loader. This does not prefetch or start an independent navigation. */
export function defer<A,E,R>(read:Effect.Effect<A,E,R>):Effect.Effect<DeferredData<A,E>,never,R|Scope.Scope> {
  return Effect.gen(function*(){
    const owner=yield* Effect.scope
    type Update={readonly result:AsyncResult.AsyncResult<A,E>;readonly retired:boolean}
    const status=yield* SubscriptionRef.make<Update>({result:AsyncResult.initial(true),retired:false})
    const fiber=yield* read.pipe(
      Effect.onExit(exit=>SubscriptionRef.set(status,{
        result:AsyncResult.fromExit(exit),retired:owner.state._tag==="Closed"
      })),
      Effect.forkScoped({startImmediately:true})
    )
    return {
      await:Fiber.join(fiber),
      current:Effect.map(SubscriptionRef.get(status),update=>update.result),
      changes:SubscriptionRef.changes(status).pipe(
        Stream.takeUntil(update=>!AsyncResult.isInitial(update.result)),
        // A settled result may be replayed to a subscriber after its owner
        // closes. Check the owner at delivery as well as at read settlement.
        Stream.filter(update=>!update.retired && owner.state._tag!=="Closed"),
        Stream.map(update=>update.result)
      )
    }
  })
}
