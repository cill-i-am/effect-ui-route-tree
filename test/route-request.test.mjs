import assert from "node:assert/strict"
import test from "node:test"
import { Effect, Queue, Stream } from "effect"
import { data, define, resolveRequests } from "effect-ui-route-tree"

const page = { id: "report" }
class Visit {
  get location() { return page }
}

for (const [kind, request] of [
  ["plain", { location: page }],
  ["own outside metadata", { location: page, outside: false }],
  ["inherited outside metadata", Object.assign(Object.create({ outside: true }), { location: page })],
  ["inherited location", new Visit()],
  ["non-enumerable location", Object.defineProperty({}, "location", { value: page })],
  ["unrelated getter", { location: page, get metadata() { throw Error("unexpected metadata read") } }]
]) {
  test(`resolveRequests admits a structural request with ${kind}`, async () => {
    const calls = []
    const leaf = define().root("report", () => "", location => Effect.succeed(location), {
      beforeLoad: location => Effect.sync(() => calls.push(["admit", location]))
    })
    const snapshots = await Effect.runPromise(resolveRequests(Stream.succeed(request), location => {
      calls.push(["select", location])
      return leaf
    }).pipe(Stream.runCollect))
    assert.deepEqual(calls, [["select", page], ["admit", page]])
    assert.deepEqual(snapshots.map(s => s.boundary._tag), ["Pending", "Ready"])
    assert.equal(data(snapshots[1], leaf), page)
  })
}

test("same-key visits retain the parent and reload only the invalidated subtree", () =>
  Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const input = yield* Queue.unbounded(), ready = yield* Queue.unbounded()
    let parents = 0, children = 0, locationReads = 0, invalidationReads = 0
    const tree = define()
    const parent = tree.root("team", () => "", () => Effect.sync(() => ++parents))
    const child = tree.child(parent, "report", () => "", () => Effect.sync(() => ++children))
    yield* resolveRequests(Stream.fromQueue(input), () => child, { trace: true }).pipe(
      Stream.filter(s => s.boundary._tag === "Ready"),
      Stream.runForEach(s => Queue.offer(ready, s)),
      Effect.forkScoped({ startImmediately: true })
    )
    class Refresh {
      get location() { locationReads++; return page }
      get invalidateFrom() { invalidationReads++; return "report" }
    }
    const visit = { location: page }
    for (const [request, expected] of [
      [visit, [1, 1]],
      [new Refresh(), [1, 2]],
      [visit, [1, 2]],
      [Object.defineProperty({ location: page }, "invalidateFrom", { value: "team" }), [2, 3]]
    ]) {
      yield* Queue.offer(input, request)
      const snapshot = yield* Queue.take(ready)
      assert.deepEqual([data(snapshot, parent), data(snapshot, child)], expected)
    }
    assert.equal(locationReads, 1)
    assert.equal(invalidationReads, 1)
  })).pipe(Effect.timeout("3 seconds"))))
