import { Cause, ScopedCache, Duration, Effect, Exit, Fiber, Queue, RcMap, Scope, Stream } from "effect"

/**
 * Share only public, idempotent reads. Keys must include every input affecting
 * the result (for example locale and revision). Never put session data,
 * guards, redirects or writes here. Both callers use the same read owner.
 */
export const makePublicRead = <Key, A, E, R>(
  lookup: (key: Key) => Effect.Effect<A, E, R>,
  options: { readonly capacity?: number; readonly freshFor?: Duration.Input } = {}
) => Effect.gen(function*() {
  const capacity = options.capacity ?? 64
  const freshness = Duration.fromInputUnsafe(options.freshFor ?? "0 millis")
  if (!Number.isSafeInteger(capacity) || capacity < 1 || !Duration.isFinite(freshness) || Duration.toMillis(freshness) < 0) {
    throw new RangeError("Expected finite freshness and a positive integer capacity")
  }
  const owner=yield* Effect.scope
  // An evicted entry can still have an active reader. A replacement entry
  // for the same key borrows that lookup instead of starting another one.
  const reads=yield* RcMap.make({
    lookup:(key:Key)=>Effect.gen(function*(){
      const flight=yield* Effect.scope
      return yield* Effect.suspend(()=>lookup(key)).pipe(Effect.onError(cause=>
        flight.state._tag==="Closed"||Cause.hasInterrupts(cause)?Effect.void:detachFailedLookup(key)
      ))
    })
  })
  const releaseRetained=(lease:Scope.Closeable)=>Effect.suspend(()=>{
    const close=Scope.close(lease,Exit.void)
    if(owner.state._tag==="Closed")return close
    // Eviction must not queue a different public read behind a retired
    // value's disposal. The read owner still joins that disposal on close.
    return close.pipe(
      Effect.ignoreCause({log:"Unhandled",message:"Unhandled error retiring public read"}),
      Effect.forkIn(owner,{startImmediately:true,uninterruptible:true}),Effect.asVoid)
  })
  const cache = yield* ScopedCache.makeWith({
    // LRU eviction releases retained data, not a caller's active read. Keep
    // acquisition alive through its result; then let the cache entry dispose
    // its resources (immediately if evicted). Owner shutdown still interrupts IO.
    lookup:(key:Key)=>Effect.flatMap(Effect.scope,entry=>Effect.acquireUseRelease(
      Scope.fork(owner),
      lease=>Effect.flatMap(Effect.forkIn(Scope.provide(RcMap.get(reads,key),lease),lease,{startImmediately:true}),Fiber.join),
      (lease,exit)=>Exit.isSuccess(exit)?Scope.addFinalizer(entry,releaseRetained(lease)):Scope.close(lease,exit)
    )),
    capacity,
    timeToLive: exit => Exit.isSuccess(exit) ? freshness : Duration.zero
  })
  function detachFailedLookup(key:Key):Effect.Effect<void>{
    // Drop both indexes before RcMap wakes borrowers of the failed lookup.
    // Evicted borrowers still receive its exit and close their own leases.
    return RcMap.invalidate(reads,key).pipe(Effect.andThen(ScopedCache.invalidate(cache,key)))
  }
  // The cache's finalizer can be waiting behind other owner cleanup. The
  // owner, not the cache's still-open index, determines whether admission
  // and delivery are live (including Effects prepared before shutdown).
  const whileOwned=<B,F>(access:Effect.Effect<B,F>)=>Effect.suspend(()=>owner.state._tag==="Closed"?Effect.interrupt:
    access.pipe(Effect.flatMap(value=>owner.state._tag==="Closed"?Effect.interrupt:Effect.succeed(value))))
  const read=(key:Key)=>whileOwned(ScopedCache.get(cache,key))
  // Only an already-settled retained success; never start or join a lookup.
  const readCached=(key:Key)=>whileOwned(ScopedCache.getSuccess(cache,key))
  return { read, readCached, warm: (key: Key) => read(key).pipe(Effect.ignore) }
})

/**
 * Opt one link into intent warming. Cancels an unstarted hover/focus timer,
 * but allows a started read to overlap the click. Closing the owner releases
 * the listeners and its participation in the read. Does not navigate or run
 * admission. Prefer native Router.prefetch for existing Effect UI Queries.
 */
export const listenPublicIntent = <R>(
  link: HTMLAnchorElement,
  warm: Effect.Effect<void, never, R>,
  options: {
    readonly delay?: Duration.Input
    /** Default true. Disable eager press reads in scroll-first lists; focus, hover and real navigation are unchanged. */
    readonly warmOnTouchStart?: boolean
  } = {}
) => Effect.gen(function*() {
  const owner = yield* Effect.scope
  let hovering = false
  let focused = false
  let active = false
  let flight = false
  const signals = Stream.callback<"wait" | "now" | "stop">(queue => Effect.acquireRelease(
    Effect.sync(() => {
      const update = () => {
        const next = hovering || focused
        if (active !== next) {
          active = next
          Queue.offerUnsafe(queue, next ? "wait" : "stop")
        }
      }
      const enter = (event: PointerEvent) => {
        if (event.pointerType === "touch") return
        hovering = true
        update()
      }
      const leave = (event: PointerEvent) => {
        if (event.pointerType === "touch") return
        hovering = false
        update()
      }
      const focus = () => { focused = true; update() }
      const blur = () => { focused = false; update() }
      const warmOnTouchStart = options.warmOnTouchStart !== false
      const touch = (event: PointerEvent) => {
        if (event.pointerType === "touch" && event.isPrimary) Queue.offerUnsafe(queue, "now")
      }
      link.addEventListener("pointerenter", enter)
      link.addEventListener("pointerleave", leave)
      link.addEventListener("focus", focus)
      link.addEventListener("blur", blur)
      if (warmOnTouchStart) link.addEventListener("pointerdown", touch)
      // The visitor can Tab onto real HTML before hydration attaches this
      // scope. Adopt the still-current keyboard cue, not pointer hover or
      // the last active element of an unfocused document. No event replay.
      if (link.matches?.(":focus-visible") && link.ownerDocument?.hasFocus()) focus()
      return () => {
        link.removeEventListener("pointerenter", enter)
        link.removeEventListener("pointerleave", leave)
        link.removeEventListener("focus", focus)
        link.removeEventListener("blur", blur)
        if (warmOnTouchStart) link.removeEventListener("pointerdown", touch)
      }
    }),
    remove => Effect.sync(remove)
  ))
  yield* signals.pipe(
    Stream.switchMap(signal => signal === "stop" ? Stream.empty : Stream.fromEffect(Effect.gen(function*() {
      if (signal === "wait") yield* Effect.sleep(options.delay ?? "50 millis")
      if (flight) return
      flight = true
      yield* warm.pipe(
        Effect.ensuring(Effect.sync(() => { flight = false })),
        Effect.forkIn(owner)
      )
    }))),
    Stream.runDrain,
    Effect.forkScoped({ startImmediately: true })
  )
})
