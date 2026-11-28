import { Effect, Fiber, Scope, Stream, SubscriptionRef } from "effect"
import { AsyncResult } from "effect/reactivity"

/** One noncritical read owned by the segment that started it. Multiple views share its outcome. */
export interface DeferredData<A,E> {
  readonly await: Effect.Effect<A,E>
  readonly current: Effect.Effect<AsyncResult.AsyncResult<A,E>>
  /** Current state followed by settlement, including its typed cause; then completes. */
  readonly changes: Stream.Stream<AsyncResult.AsyncResult<A,E>>
}

/** Call inside an admitted loader. This does not prefetch or start an independent navigation. */
export function defer<A,E,R>(read:Effect.Effect<A,E,R>):Effect.Effect<DeferredData<A,E>,never,R|Scope.Scope> {
  return Effect.gen(function*(){
    const status=yield* SubscriptionRef.make<AsyncResult.AsyncResult<A,E>>(AsyncResult.initial(true))
    const fiber=yield* read.pipe(
      Effect.onExit(exit=>SubscriptionRef.set(status,AsyncResult.fromExit(exit))),
      Effect.forkScoped({startImmediately:true})
    )
    return {
      await:Fiber.join(fiber),
      current:SubscriptionRef.get(status),
      changes:SubscriptionRef.changes(status).pipe(Stream.takeUntil(s=>!AsyncResult.isInitial(s)))
    }
  })
}
