import assert from "node:assert/strict"
import test from "node:test"
import { Deferred, Effect, Exit, Fiber, Queue, Scope, Stream } from "effect"
import { define, data } from "effect-ui-route-tree"
import { acquireRouteResult, withRouteResult } from "effect-ui-route-tree/server"
import { defer } from "effect-ui-route-tree/deferred"

const run = work => Effect.runPromise(Effect.scoped(work).pipe(Effect.timeout("3 seconds")))
const timeout = { timeout: "2 seconds" }

test("closing request A during a nested loader leaves the independent B render intact", () => run(Effect.gen(function* () {
  const started = yield* Queue.unbounded(), live = new Set(), closed = [], rendered = []
  const a = Promise.withResolvers(), b = Promise.withResolvers()
  const tree = define()
  const parent = tree.root("project", x => x.project, x => Effect.acquireRelease(
    Effect.sync(() => { live.add(x.project); return x.project }),
    id => Effect.sync(() => { live.delete(id); closed.push(id) })
  ))
  const child = tree.child(parent, "document", x => x.document, (x, id) => Effect.gen(function* () {
    yield* Queue.offer(started, id)
    yield* Effect.promise(() => id === "A" ? a.promise : b.promise)
    assert.ok(live.has(id))
    return `${id}/${x.document}`
  }))
  const request = project => withRouteResult({ project, document: "same" }, () => child, timeout, result => Effect.sync(() => {
    assert.equal(result._tag, "Ready")
    const value = data(result.snapshot, child)
    rendered.push(value)
    return value
  }))
  const fa = yield* request("A").pipe(Effect.forkScoped)
  assert.equal(yield* Queue.take(started), "A")
  const fb = yield* request("B").pipe(Effect.forkScoped)
  assert.equal(yield* Queue.take(started), "B")
  yield* Fiber.interrupt(fa)
  assert.deepEqual([...live], ["B"])
  assert.deepEqual(closed, ["A"])
  a.resolve(); b.resolve()
  assert.equal(yield* Fiber.join(fb), "B/same")
  assert.deepEqual(rendered, ["B/same"])
  assert.deepEqual(closed, ["A", "B"])
})))

test("an admitted request's deferred panel retires without silencing another request", () => run(Effect.gen(function* () {
  const ready = yield* Queue.unbounded(), live = new Set(), closed = []
  const a = Promise.withResolvers(), b = Promise.withResolvers()
  const tree = define()
  const parent = tree.root("workspace", x => x, id => Effect.acquireRelease(
    Effect.sync(() => { live.add(id); return id }),
    id => Effect.sync(() => { live.delete(id); closed.push(id) })
  ))
  const child = tree.child(parent, "panel", x => x, (_, id) => defer(Effect.gen(function* () {
    yield* Effect.promise(() => id === "A" ? a.promise : b.promise)
    assert.ok(live.has(id))
    return id
  })))
  const read = id => Effect.gen(function* () {
    const scope = yield* Scope.make()
    const result = yield* acquireRouteResult(id, () => child, timeout).pipe(Scope.provide(scope))
    assert.equal(result._tag, "Ready")
    return { scope, panel: data(result.snapshot, child) }
  })
  const first = yield* read("A"), second = yield* read("B")
  const firstUpdates = yield* first.panel.changes.pipe(Stream.runForEach(s => Queue.offer(ready, s._tag)), Effect.forkScoped({startImmediately:true}))
  assert.equal(yield* Queue.take(ready), "Initial")
  yield* Scope.close(first.scope, Exit.void)
  yield* Fiber.join(firstUpdates)
  assert.deepEqual(yield* Queue.clear(ready), [])
  assert.deepEqual([...live], ["B"])
  a.resolve(); b.resolve()
  assert.equal(yield* second.panel.await, "B")
  assert.deepEqual(yield* Stream.runCollect(first.panel.changes), [])
  assert.equal((yield* Stream.runCollect(second.panel.changes)).at(-1)._tag, "Success")
  yield* Scope.close(second.scope, Exit.void)
  assert.deepEqual(closed, ["A", "B"])
})))

test("disconnect joins nested cleanup before releasing that request's borrowed parent", () => run(Effect.gen(function* () {
  const entered = yield* Deferred.make(), cleanup = yield* Deferred.make(), unblock = yield* Deferred.make()
  const closed = [], live = new Set(), tree = define()
  const parent = tree.root("report", id => id, id => Effect.acquireRelease(
    Effect.sync(() => { live.add(id); return id }),
    id => Effect.sync(() => { closed.push(id); live.delete(id) })
  ))
  const child = tree.child(parent, "document", id => id, (_, id) => id === "B" ? Effect.succeed(id) : Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.gen(function* () {
      yield* Deferred.succeed(cleanup, undefined)
      yield* Deferred.await(unblock)
      assert.ok(live.has(id), "borrowed parent must still be usable during child cleanup")
      closed.push("child:" + id)
    }))
    yield* Deferred.succeed(entered, undefined)
    return yield* Effect.never
  }))
  const request = id => withRouteResult(id, () => child, timeout, r => Effect.sync(() => {
    assert.equal(r._tag, "Ready")
    return data(r.snapshot, child)
  }))
  const a = yield* request("A").pipe(Effect.forkScoped)
  yield* Deferred.await(entered)
  const cancellation = yield* Fiber.interrupt(a).pipe(Effect.forkScoped)
  yield* Deferred.await(cleanup)
  assert.ok(live.has("A"))
  assert.equal(yield* request("B"), "B")
  assert.deepEqual(closed, ["B"])
  yield* Deferred.succeed(unblock, undefined)
  yield* Fiber.join(cancellation)
  assert.deepEqual(closed, ["B", "child:A", "A"])
})))

const closeDuringAcquire = (nested = false, skipClose = false) => run(Effect.gen(function* () {
  const lifecycle = [], live = new Set(), acquired = yield* Queue.unbounded(), permit = yield* Deferred.make()
  const tree = define()
  const parent = tree.root("owner", r => r.owner, r => Effect.acquireRelease(
    Effect.sync(() => { lifecycle.push("open:" + r.owner); live.add(r.owner); return r.owner }),
    id => Effect.sync(() => { lifecycle.push("close:" + id); live.delete(id) })
  ))
  const middle = tree.child(parent, "middle", r => r.record, (r, owner) => Effect.acquireRelease(
    Effect.sync(() => { lifecycle.push("middle+" + owner); return owner + "/" + r.record }),
    () => Effect.sync(() => lifecycle.push("middle-" + owner))
  ))
  const child = tree.child(nested ? middle : parent, "child", r => r.record, (r, value) => Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.sync(() => lifecycle.push("child-" + r.owner)))
    yield* Queue.offer(acquired, r.owner)
    if (r.owner === "A") yield* Deferred.await(permit)
    assert.ok(live.has(r.owner), "borrowed parent must still be live")
    return value
  }))
  const host = yield* Effect.scope, scopeA = yield* Scope.fork(host), scopeB = yield* Scope.fork(host)
  const request = (owner, scope) => Scope.provide(acquireRouteResult({owner, record:"same"}, () => child, timeout), scope)
  const a = yield* request("A", scopeA).pipe(Effect.forkScoped({startImmediately:true}))
  assert.equal(yield* Queue.take(acquired), "A")
  const b = yield* request("B", scopeB).pipe(Effect.forkScoped({startImmediately:true}))
  assert.equal(yield* Queue.take(acquired), "B")
  const resultB = yield* Fiber.join(b)
  assert.equal(resultB._tag, "Ready")
  assert.equal(data(resultB.snapshot, child), nested ? "B/same" : "B")
  // The acquisition fiber stays hosted by the outer scope; close only the
  // supplied request scope, without explicitly interrupting the caller.
  if (!skipClose) yield* Scope.close(scopeA, Exit.void)
  yield* Deferred.succeed(permit, undefined)
  const resultA = yield* Fiber.await(a)
  if (skipClose) return Exit.isSuccess(resultA) ? resultA.value._tag : "Interrupted"
  assert.ok(Exit.isFailure(resultA), "canceled acquisition must not return a result")
  assert.deepEqual([...live], ["B"])
  const retryScope = yield* Scope.fork(host)
  const retry = yield* request("A", retryScope)
  assert.equal(retry._tag, "Ready")
  assert.equal(data(retry.snapshot, child), nested ? "A/same" : "A")
  assert.deepEqual([...live].sort(), ["A", "B"])
  yield* Scope.close(retryScope, Exit.void)
  assert.deepEqual([...live], ["B"])
  yield* Scope.close(scopeB, Exit.void)
  assert.deepEqual([...live], [])
  return lifecycle
}))

test("closing the supplied request scope while acquire is pending allows an independent fresh retry", async () => {
  assert.deepEqual(await closeDuringAcquire(), [
    "open:A", "open:B", "child-A", "close:A",
    "open:A", "child-A", "close:A", "child-B", "close:B"
  ])
})

test("holdout: explicit scope closure drains a three-level branch before retry", async () => {
  assert.deepEqual(await closeDuringAcquire(true), [
    "open:A", "middle+A", "open:B", "middle+B", "child-A", "middle-A", "close:A",
    "open:A", "middle+A", "child-A", "middle-A", "close:A", "child-B", "middle-B", "close:B"
  ])
})

test("negative: omitting request scope closure allows the pending result to become Ready", async () => {
  assert.equal(await closeDuringAcquire(false, true), "Ready")
})
