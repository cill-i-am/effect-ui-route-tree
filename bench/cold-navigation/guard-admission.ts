import { Deferred, Effect, Fiber, Option, Stream } from "effect"
import { TestClock } from "effect/testing"
import { data, define, forbidden, resolve } from "effect-ui-route-tree"

// Separate from the HTTP timing fixture: deterministically exercise a guard
// barrier BETWEEN independent reads, including denial and recovery on a fresh
// visit. No injected clock or admission work enters any measured bundle.
const check = (condition: boolean, message: string) => {
  if (!condition) throw Error(message)
}
const visit = (verdict: "allow" | "deny") => Effect.scoped(Effect.gen(function* () {
  const entered = yield* Deferred.make<void>()
  const releaseGuard = yield* Deferred.make<void>()
  const firstStarted = yield* Deferred.make<void>()
  const secondStarted = yield* Deferred.make<void>()
  const releaseReads = yield* Deferred.make<void>()
  const orderedStarted = yield* Deferred.make<string>()
  const d = define<"allow" | "deny">()
  const root = d.root("root", () => "root", () => Effect.void)
  const prefix = d.independent(root, "prefix", { deps: () => "prefix", load: () => Effect.succeed("prefix") })
  const guarded = d.independent(prefix, "guarded", {
    deps: location => location,
    beforeLoad: location => Effect.gen(function* () {
      yield* Deferred.succeed(entered, undefined)
      yield* Deferred.await(releaseGuard)
      if (location === "deny") return yield* Effect.fail(forbidden("Read denied"))
    }),
    load: () => Deferred.succeed(firstStarted, undefined).pipe(Effect.andThen(Deferred.await(releaseReads)), Effect.as("first"))
  })
  const tail = d.independent(guarded, "tail", {
    deps: () => "tail",
    load: () => Deferred.succeed(secondStarted, undefined).pipe(Effect.andThen(Deferred.await(releaseReads)), Effect.as("second"))
  })
  const ordered = d.child(tail, "ordered", () => "ordered", (_, parent) =>
    Deferred.succeed(orderedStarted, parent).pipe(Effect.as(parent)))
  const reading = yield* resolve(Stream.succeed(verdict), () => ordered).pipe(
    Stream.filter(snapshot => snapshot.boundary._tag !== "Pending"), Stream.runHead,
    Effect.forkScoped({ startImmediately: true })
  )
  yield* Deferred.await(entered)
  yield* TestClock.adjust("1 millis")
  check(!(yield* Deferred.isDone(firstStarted)), "Guard's read started before admission")
  check(!(yield* Deferred.isDone(secondStarted)), "Descendant read started before admission")
  check(!(yield* Deferred.isDone(orderedStarted)), "Ordered child started before admission")
  yield* Deferred.succeed(releaseGuard, undefined)
  if (verdict === "allow") {
    yield* Deferred.await(firstStarted)
    yield* TestClock.adjust("1 millis")
    check(yield* Deferred.isDone(secondStarted), "Admitted independent group did not overlap")
    check(!(yield* Deferred.isDone(orderedStarted)), "Ordered child started before parent data")
  }
  // Release even in the denial case so an erroneous speculative read cannot
  // leave the test blocked: the start and terminal assertions still reject it.
  yield* Deferred.succeed(releaseReads, undefined)
  const result = yield* Fiber.join(reading)
  if (Option.isNone(result)) throw Error("Missing terminal snapshot")
  const snapshot = result.value
  check(data(snapshot, prefix) === "prefix", "Admitted prefix missing")
  if (verdict === "deny") {
    check(snapshot.boundary._tag === "Failed" && snapshot.boundary.segment === "guarded" &&
      snapshot.boundary.issue._tag === "Forbidden", "Wrong denial boundary")
    check(!(yield* Deferred.isDone(firstStarted)) && !(yield* Deferred.isDone(secondStarted)) &&
      !(yield* Deferred.isDone(orderedStarted)), "Denied branch performed a read")
  } else {
    check(snapshot.boundary._tag === "Ready", "Admitted branch not ready")
    check(data(snapshot, guarded) === "first" && data(snapshot, tail) === "second" &&
      data(snapshot, ordered) === "second", "Wrong admitted data")
    check((yield* Deferred.await(orderedStarted)) === "second", "Ordered child did not receive parent data")
  }
  return { verdict, boundary: snapshot.boundary._tag, firstStarted: yield* Deferred.isDone(firstStarted),
    secondStarted: yield* Deferred.isDone(secondStarted), orderedStarted: yield* Deferred.isDone(orderedStarted) }
})).pipe(Effect.provide(TestClock.layer()))

// Node is the harness boundary; the timer is wall-clock protection against a
// broken scheduler, not a criterion for deciding whether reads overlapped.
const timer = setTimeout(() => { throw Error("Admission probe timed out") }, 8000)
try {
  for (const verdict of ["deny", "allow"] as const) console.log(JSON.stringify(await Effect.runPromise(visit(verdict))))
} finally {
  clearTimeout(timer)
}
