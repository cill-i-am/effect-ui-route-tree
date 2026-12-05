import { Route } from "@effect/ui"
import { Effect, Schema } from "effect"
import { atRoute, data, define, forbidden } from "effect-ui-route-tree"
import { withRouteResult } from "effect-ui-route-tree/server"

const routes = Route.union({
  Survey: Route.make("/surveys/:shelf", { params: { shelf: Schema.String } }),
  Reading: Route.make("/surveys/:shelf/readings/:number", {
    params: { shelf: Schema.String, number: Schema.Int }, search: { view: Schema.Literals(["surface", "deep"]) }
  })
})
type Location = typeof routes.Type
const events: string[] = []
const survey = define<Location>().fromDeps(undefined, "survey", {
  deps: route => route.params.shelf,
  beforeLoad: route => Effect.sync(() => events.push(`guard:${route.params.shelf}`)).pipe(
    Effect.andThen(route.params.shelf === "closed" ? Effect.fail(forbidden("Survey not available")) : Effect.void)),
  load: shelf => Effect.acquireRelease(
    Effect.sync(() => { events.push(`open:${shelf}`); return { shelf, live: true } }),
    handle => Effect.sync(() => { handle.live = false; events.push(`close:${handle.shelf}`) }))
})
const reading = define<typeof routes.cases.Reading.Type>().child(survey, "reading",
  route => `${route.params.number}:${route.search.view}`, (route, parent) => Effect.sync(() => {
    if (!parent.live) throw Error("Closed parent")
    const value = `${parent.shelf}:${route.params.number}:${route.search.view}`
    events.push(`read:${value}`)
    return value
  }))
const select = routes.match({
  Survey: route => atRoute(route, survey), Reading: route => atRoute(route, reading)
})
const read = (location: Location) => Effect.runPromise(withRouteResult(location, select, { timeout: 500 }, result => Effect.sync(() =>
  result._tag === "Ready"
    ? { tag: result._tag, shelf: data(result.snapshot, survey)?.shelf, reading: data(result.snapshot, reading) ?? null }
    : { tag: result._tag })))
const allowed = await read(routes.Reading({ params: { shelf: "Été", number: 7 }, search: { view: "deep" } }))
const denied = await read(routes.Reading({ params: { shelf: "closed", number: 8 }, search: { view: "surface" } }))
const parent = await read(routes.Survey({ params: { shelf: "Été" } }))
const actual = { allowed, denied, parent, events }
const expected = {
  allowed: { tag: "Ready", shelf: "Été", reading: "Été:7:deep" }, denied: { tag: "Forbidden" },
  parent: { tag: "Ready", shelf: "Été", reading: null },
  events: ["guard:Été", "open:Été", "read:Été:7:deep", "close:Été", "guard:closed", "guard:Été", "open:Été", "close:Été"]
}
if (JSON.stringify(actual) !== JSON.stringify(expected)) throw Error(JSON.stringify(actual))
console.log(JSON.stringify(actual))
