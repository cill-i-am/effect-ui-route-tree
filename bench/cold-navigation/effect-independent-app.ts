import { Route } from "@effect/ui"
import { BrowserRouter } from "@effect/ui/html"
import { Effect, Stream } from "effect"
import { atRoute, data, define, unavailable } from "effect-ui-route-tree"
import { shareRefreshableSection } from "effect-ui-route-tree/effect-ui"

const routes = Route.union({
  Summary: Route.make("/workspace/reports/summary"),
  Audit: Route.make("/workspace/reports/audit")
})
const read = (path: string) => Effect.tryPromise({
  try: async signal => {
    const response = await fetch(path, { signal })
    if (!response.ok) throw Error(`Read failed: ${path}`)
    return response.text()
  },
  catch: () => unavailable(`Read failed: ${path}`)
})
const root = define<typeof routes.Type>().root("root", () => "root", () => Effect.void)
const workspace = define<typeof routes.Type>().independent(root, "workspace", { deps: () => "workspace", load: () => read("/api/workspace") })
const reports = define<typeof routes.Type>().independent(workspace, "reports", { deps: () => "reports", load: () => read("/api/reports") })
const summary = define<typeof routes.cases.Summary.Type>().independent(reports, "summary", { deps: () => "summary", load: () => read("/api/summary") })
const audit = define<typeof routes.cases.Audit.Type>().independent(reports, "audit", { deps: () => "audit", load: () => read("/api/audit") })
const select = routes.match({ Summary: route => atRoute(route, summary), Audit: route => atRoute(route, audit) })

const main = document.querySelector("main")
if (!(main instanceof HTMLElement)) throw Error("Missing fixture UI")
Effect.runFork(Effect.scoped(Effect.gen(function* () {
  const section = yield* shareRefreshableSection(routes, select)
  yield* section.changes.pipe(Stream.runForEach(outcome => Effect.sync(() => {
    if (outcome._tag !== "Matched" || outcome.snapshot.boundary._tag === "Pending") return
    const snapshot = outcome.snapshot
    const parent = data(snapshot, workspace)
    const middle = data(snapshot, reports)
    const leaf = data(snapshot, summary) ?? data(snapshot, audit)
    if (parent === undefined || middle === undefined || leaf === undefined) return
    const heading = document.createElement("h1")
    heading.textContent = `${parent} / ${middle} / ${leaf}`
    main.replaceChildren(heading)
  })))
})).pipe(Effect.provide(BrowserRouter.layer({ routes, focus: false }))))
