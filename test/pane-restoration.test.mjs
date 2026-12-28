import assert from "node:assert/strict"
import { getEventListeners } from "node:events"
import test from "node:test"
import { Route, Router } from "@effect/ui"
import { Cause, Effect, Exit, Scope } from "effect"
import { makePaneRestoration } from "effect-ui-route-tree/panes"

const routes = Route.union({ Home: Route.make("/") })
const run = work => Effect.runPromise(Effect.scoped(work).pipe(Effect.provide(Router.memory({ routes, url: "/" }))))
const intents = ["pointerdown", "touchstart", "wheel", "keydown"]

const seed = Effect.gen(function* () {
  const panes = yield* makePaneRestoration({ entryKey: () => "entry" })
  const captures = [], scrolls = [], content = {}
  const element = Object.assign(new EventTarget(), {
    scrollLeft: 3, scrollTop: 35, scrollWidth: 100, clientWidth: 50, scrollHeight: 100, clientHeight: 50,
    scrollTo({ left, top }) { scrolls.push([left, top]); this.scrollLeft = left; this.scrollTop = top }
  })
  const listeners = () => ["scroll", ...intents].flatMap(name => getEventListeners(element, name).map(() => name))
  const capture = y => { captures.push(y); return { key: "row", start: 30 } }
  yield* Effect.scoped(panes.bind(element, "list", { rowAnchor: { capture, locate: () => 30 } }))
  assert.deepEqual(listeners(), [])
  element.scrollTop = element.scrollLeft = 0
  const bind = locate => panes.bind(element, "list", { restore: true, content, rowAnchor: { capture, locate } })
  return { element, content, listeners, bind, captures, scrolls }
})

function observe(t, onObserve) {
  const original = globalThis.ResizeObserver
  t.after(() => {
    if (original === undefined) delete globalThis.ResizeObserver
    else globalThis.ResizeObserver = original
  })
  const state = { disconnects: 0 }
  globalThis.ResizeObserver = class {
    constructor(deliver) { state.deliver = deliver }
    observe(target) { onObserve(target) }
    disconnect() { state.disconnects++ }
  }
  return state
}

for (const failure of ["locate", "observe"]) {
  test(`failed ${failure} leaves no pane callback that can overwrite a subsequent restore`, t => run(Effect.gen(function* () {
    const { element, content, listeners, bind, captures, scrolls } = yield* seed
    const fault = Error(failure), targets = []
    const resize = observe(t, target => { targets.push(target); if (target === element) throw fault })
    const scope = yield* Scope.fork(yield* Effect.scope)
    const result = yield* Effect.exit(Scope.provide(bind(() => {
      if (failure === "locate") throw fault
      return 120
    }), scope))
    assert.ok(Exit.isFailure(result) && Cause.hasDies(result.cause))
    assert.equal(Cause.squash(result.cause), fault)
    assert.deepEqual(targets, failure === "observe" ? [content, element] : [])
    const immediately = listeners()
    yield* Scope.close(scope, Exit.void)
    const afterClose = listeners()
    element.scrollHeight = 200
    resize.deliver?.()
    element.scrollTop = 39
    element.dispatchEvent(new Event("scroll"))
    yield* Effect.scoped(bind(key => key === "row" ? 60 : undefined))
    assert.deepEqual({ immediately, afterClose, captures, scrolls }, {
      immediately: [], afterClose: [], captures: [35], scrolls: [[3, 65]]
    })
    assert.equal(resize.disconnects, failure === "observe" ? 1 : 0)
  })))
}

test("an absent row falls back to the saved pixel position", () => run(Effect.gen(function* () {
  const { bind, scrolls, listeners } = yield* seed
  yield* Effect.scoped(bind(() => undefined))
  assert.deepEqual(scrolls, [[3, 35]])
  assert.deepEqual(listeners(), [])
})))

for (const next of ["grow", "close", ...intents]) {
  test(`pending pane restoration on ${next}`, t => run(Effect.gen(function* () {
    const { element, content, listeners, bind, scrolls } = yield* seed
    const targets = [], resize = observe(t, target => targets.push(target))
    yield* Effect.scoped(Effect.gen(function* () {
      yield* bind(() => 120)
      assert.deepEqual(targets, [content, element])
      assert.deepEqual(listeners(), ["scroll", ...intents])
      assert.deepEqual(scrolls, [])
      if (next === "close") return
      if (next !== "grow") element.dispatchEvent(new Event(next))
      element.scrollHeight = 200
      resize.deliver()
    }))
    element.scrollHeight = 200
    resize.deliver()
    assert.deepEqual(scrolls, next === "grow" ? [[3, 125]] : [])
    assert.equal(resize.disconnects, 1)
    assert.deepEqual(listeners(), [])
  })))
}
