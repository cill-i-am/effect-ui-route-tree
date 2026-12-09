import { createServer } from "node:http"
import { Route } from "@effect/ui"
import { Effect, Option, Schema } from "effect"
import { atRoute, data, define, forbidden, isLocalRedirect, notFound, unavailable } from "effect-ui-route-tree"
import { redirectTo } from "effect-ui-route-tree/effect-ui"
import { withRouteResult } from "effect-ui-route-tree/server"

const routes = Route.union({
  Report: Route.make("/reports/:id", { params: { id: Schema.Int } }),
  Archive: Route.make("/archives/:shelf", {
    params: { shelf: Schema.String }, search: { edition: Schema.Int }
  })
})
type Location = typeof routes.Type
type Reply =
  | { readonly status: 200 | 403 | 404 | 500 | 503 | 504; readonly body: string }
  | { readonly status: 302; readonly location: string }

export function reportServer(observe?: (event: string) => void) {
  const resource = define<Location>().fromDeps(undefined, "record", {
    deps: route => routes.print(route),
    beforeLoad: route => route._tag === "Report" && route.params.id === 0
      ? Effect.fail(forbidden("Report forbidden"))
      : Effect.void,
    load: key => Effect.acquireRelease(
      Effect.sync(() => { observe?.("open " + key); return { key, open: true } }),
      handle => Effect.sync(() => { handle.open = false; observe?.("close " + handle.key) })
    )
  })
  const report = define<typeof routes.cases.Report.Type>().fromDeps(resource, "report", {
    deps: route => route.params.id,
    load: id => {
      switch (id) {
        case 404: return Effect.fail(notFound("Report missing"))
        case 503: return Effect.fail(unavailable("Report unavailable"))
        case 302: return Effect.fail(redirectTo(routes, routes.Report({ params: { id: 7 } })))
        case 504: return Effect.never
        default: return Effect.succeed("Report " + id)
      }
    }
  })
  const archive = define<typeof routes.cases.Archive.Type>().fromDeps(resource, "archive", {
    deps: route => ({ shelf: route.params.shelf, edition: route.search.edition }),
    load: ({ shelf, edition }) => edition === 0
      ? Effect.fail(redirectTo(routes, routes.Archive({ params: { shelf }, search: { edition: 2 } })))
      : Effect.succeed(shelf + " edition " + edition)
  })
  const select = routes.match({
    Report: route => atRoute(route, report),
    Archive: route => atRoute(route, archive)
  })
  const buffer = (route: Location) => withRouteResult(route, select, { timeout: "500 millis" },
    result => Effect.sync((): Reply => {
      switch (result._tag) {
        case "Ready": {
          const handle = data(result.snapshot, resource)
          const body = result.snapshot.location._tag === "Report"
            ? data(result.snapshot, report)
            : data(result.snapshot, archive)
          if (!handle?.open || body === undefined) throw Error("Missing live route data")
          observe?.("render " + handle.key)
          return { status: 200, body }
        }
        case "NotFound": return { status: 404, body: result.message }
        case "Forbidden": return { status: 403, body: result.message }
        case "Unavailable": return { status: 503, body: result.message }
        case "TimedOut": return { status: 504, body: "Route readiness timed out" }
        case "Redirect": return isLocalRedirect(result.to)
          ? { status: 302, location: result.to }
          : { status: 500, body: "Invalid redirect" }
      }
    })
  )

  return createServer((request, response) => {
    if (request.method !== "GET") {
      response.writeHead(405, { Allow: "GET" }).end()
      return
    }
    const route = routes.parse(request.url ?? "/")
    if (Option.isNone(route)) {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Unknown route")
      return
    }
    void Effect.runPromise(buffer(route.value)).then(reply => {
      // The route scope has closed. Commit the detached status and headers before the body.
      if (reply.status === 302) {
        response.writeHead(reply.status, { Location: reply.location }).end()
      } else {
        response.writeHead(reply.status, { "Content-Type": "text/plain; charset=utf-8" }).end(reply.body)
      }
    }, () => {
      response.writeHead(500).end()
    })
  })
}

if (import.meta.main) {
  const server = reportServer()
  server.listen(0, "127.0.0.1", () => {
    const address = server.address()
    if (address && typeof address !== "string") {
      console.log("http://127.0.0.1:" + address.port + "/reports/7")
    }
  })
}
