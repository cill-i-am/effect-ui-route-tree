import assert from "node:assert/strict"
import test from "node:test"
import { Route, Router } from "@effect/ui"
import { Effect, Fiber, Option, Queue, Schema, Stream } from "effect"
import { atRoute, data, define, matchFrame, RouteConfigurationError } from "effect-ui-route-tree"
import { observeSection } from "effect-ui-route-tree/effect-ui"

const params = { id: Schema.Int }
const routes = Route.union({
  Activity: Route.make("/projects/:id/activity", { params }),
  Notes: Route.make("/projects/:id/notes", { params })
})
const activityRoute = routes.Activity({ params: { id: 41 } })
const notesRoute = routes.Notes({ params: { id: 41 } })

function makeProjectFeature(events) {
  const project = define().fromDeps(undefined, "project", {
    deps: route => route.params.id,
    load: id => Effect.acquireRelease(
      Effect.sync(() => { events.push("open:" + id); return { title: "Project " + id } }),
      () => Effect.sync(() => { events.push("close:" + id) })
    )
  })
  const activity = define().child(project, "activity", () => "", (_, parent) => Effect.succeed(parent.title + ":activity"))
  const notes = define().child(project, "notes", () => "", (_, parent) => Effect.succeed(parent.title + ":notes"))
  const select = routes.match({
    Activity: route => atRoute(route, activity),
    Notes: route => atRoute(route, notes)
  })
  return { select, project, activity, notes }
}

function visitSiblings(rebuild) {
  const events = []
  const feature = makeProjectFeature(events)
  const separateRenderer = makeProjectFeature(events)
  const select = rebuild ? route => makeProjectFeature(events).select(route) : feature.select
  return Effect.runPromise(Effect.scoped(Effect.gen(function* () {
    const router = yield* Router.Router
    const ready = yield* Queue.unbounded()
    const observation = yield* observeSection(routes, select).pipe(
      Stream.filter(event => event._tag === "Matched" && event.snapshot.boundary._tag === "Ready"),
      Stream.runForEach(event => Queue.offer(ready, event.snapshot)),
      Effect.forkScoped({ startImmediately: true })
    )
    const take = Effect.raceFirst(Queue.take(ready), Fiber.join(observation).pipe(Effect.andThen(Effect.never)))
    const first = yield* take
    yield* router.push(notesRoute)
    const second = yield* take
    yield* router.back
    const back = yield* take
    const project = data(first, feature.project)
    assert.equal(project?.title, "Project 41")
    return {
      visits: [first, second, back].map(snapshot => snapshot.location._tag),
      titles: [data(first, feature.activity), data(second, feature.notes), data(back, feature.activity)],
      retained: [second, back].every(snapshot => data(snapshot, feature.project) === project),
      foreignFrames: [first, second, back].map(snapshot => Option.isSome(matchFrame(snapshot, separateRenderer.project))),
      foreignData: [data(first, separateRenderer.activity), data(second, separateRenderer.notes), data(back, separateRenderer.activity)],
      events
    }
  })).pipe(Effect.provide(Router.memory({ routes, url: routes.print(activityRoute) })), Effect.timeout("3 seconds")))
}

test("feature factories share stable definitions across selection and frame reads", async () => {
  assert.deepEqual(await visitSiblings(false), {
    visits: ["Activity", "Notes", "Activity"],
    titles: ["Project 41:activity", "Project 41:notes", "Project 41:activity"],
    retained: true,
    foreignFrames: [false, false, false],
    foreignData: [undefined, undefined, undefined],
    events: ["open:41", "close:41"]
  })
  await assert.rejects(visitSiblings(true),
    error => error instanceof RouteConfigurationError && error.message === "Route ID used by two definitions: project")
})
