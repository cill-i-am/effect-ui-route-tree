import { Command, Component, Mount, Route, Router, Subscription, UiSchema } from "@effect/ui"
import { BrowserHost, BrowserRouter, Html } from "@effect/ui/html"
import { Context, Effect, Result, Schema as S, Stream } from "effect"
import { atRoute, data, define, forbidden, notFound, unavailable } from "effect-ui-route-tree"
import { RetryTicket, shareRefreshableSection } from "effect-ui-route-tree/effect-ui"

const params = { id: S.Int }
const routes = Route.union({
  Home: Route.make("/"),
  Project: Route.make("/projects/:id", { params }),
  Activity: Route.make("/projects/:id/activity", { params }),
  Missing: Route.make("/*")
})
type Location = typeof routes.Type
const record = S.Struct({ id: S.Int, title: S.String, owner: S.String, activity: S.Array(S.String) })
const available = S.Struct({ record, downloadUrl: S.String })
const phase = UiSchema.TaggedEnum({
  Loading: {}, Home: {}, Open: { value: available }, Problem: { message: S.String, retry: S.optionalKey(RetryTicket) }
})
const message = UiSchema.TaggedEnum({ Retry: { ticket: RetryTicket }, Settled: { route: routes, phase } })

// The fixed sample is public. A production API must enforce its own authorization.
const top = define<Location>().root("desk", () => "", () => Effect.void)
type ProjectRoute = Extract<Location, { readonly _tag: "Project" | "Activity" }>
const project = define<ProjectRoute>().fromDeps(top, "project", {
  deps: route => route.params.id,
  beforeLoad: route => route.params.id > 0 ? Effect.void : Effect.fail(forbidden("Project not available")),
  load: id => Effect.gen(function*() {
    const response = yield* Effect.tryPromise({
      try: async signal => {
        const res = await fetch("/records/" + id + ".json", { signal, headers: { Accept: "application/json" } })
        if (!res.ok) {
          await res.body?.cancel()
          return Result.fail(res.status === 404 ? notFound("Project not found") : unavailable("The record could not be loaded"))
        }
        try {
          const json: unknown = await res.json()
          return Result.succeed(json)
        } catch {
          return Result.fail(unavailable("The record was not valid JSON"))
        }
      },
      catch: () => unavailable("The record could not be loaded")
    })
    const json = yield* Effect.fromResult(response)
    const value = yield* S.decodeUnknownEffect(record)(json).pipe(
      Effect.mapError(() => unavailable("The record format was not recognized"))
    )
    if (value.id !== id) return yield* Effect.fail(unavailable("The record ID did not match"))
    // The download belongs to this admitted parent, not to either tab.
    const downloadUrl = yield* Effect.acquireRelease(
      Effect.sync(() => URL.createObjectURL(new Blob([JSON.stringify(value)], { type: "application/json" }))),
      url => Effect.sync(() => URL.revokeObjectURL(url))
    )
    return { record: value, downloadUrl }
  })
})
const overview = define<typeof routes.cases.Project.Type>().child(project, "overview", () => "", () => Effect.void)
const activity = define<typeof routes.cases.Activity.Type>().child(project, "activity", () => "", () => Effect.void)
const missing = define<typeof routes.cases.Missing.Type>().child(top, "missing", () => "", () => Effect.fail(notFound("Page not found")))
const select = routes.match({
  Home: loc => atRoute(loc, top), Project: loc => atRoute(loc, overview),
  Activity: loc => atRoute(loc, activity), Missing: loc => atRoute(loc, missing)
})
const connect = shareRefreshableSection(routes, select, {pendingAfter: "80 millis"})
class DeskSession extends Context.Service<DeskSession, Effect.Success<typeof connect>>()("desk/session") {}
class RetryRead extends Command.Service<RetryRead>()("desk/retry", {
  args: { ticket: RetryTicket }, success: S.Void
}) {}

// Transfer focus before keyboard activation removes its own button.
const retryFocus = Mount.make("desk/retry-focus", {}, (button: HTMLButtonElement) =>
  Effect.acquireUseRelease(Effect.sync(() => {
    const activate = (event: MouseEvent) => {
      if (event.isTrusted && event.detail === 0 && document.activeElement === button)
        button.closest("main")?.querySelector<HTMLElement>("[data-desk-home]")?.focus({preventScroll: true})
    }
    button.addEventListener("click", activate, true)
    return () => button.removeEventListener("click", activate, true)
  }), () => Effect.never, dispose => Effect.sync(dispose)).pipe(Effect.as(Component.noop)))

const screen = Html.component({
  name: "ProjectDesk", props: S.Struct({ route: routes }), model: S.Struct({ route: routes, phase }),
  message, restore: false
}).make({
  init: ({props}) => ({ route: props.route, phase: phase.Loading() }),
  update: {
    Retry: ($, {ticket}) => $.evolve({}).run(Command.asNoop(RetryRead.make({ticket}))),
    Settled: ($, {route, phase}) => $.evolve({route, phase})
  },
  subscriptions: () => [Subscription.make("project-tree", Stream.unwrap(Effect.map(DeskSession, session =>
    session.changes.pipe(Stream.filter(entry => entry._tag === "Matched"), Stream.map(({snapshot}) => {
      const value = data(snapshot, project)
      const b = snapshot.boundary
      const view = b._tag === "Failed" ? phase.Problem({
        message: b.issue._tag === "Redirect" ? "Redirect unavailable" : b.issue.message,
        ...(b.issue._tag === "Unavailable" && {retry: b.retry})
      }) : b._tag === "Pending" ? phase.Loading() : value ? phase.Open({value}) : phase.Home()
      return message.Settled({route:snapshot.location, phase:view})
    })))))],
  view: (h, m) => {
    const content = () => {
      switch (m.phase._tag) {
        case "Loading": return h.p.attr("role","status").children("Loading project…")
        case "Problem": return h.section(h.div.attr("role","alert").children(h.h1(m.phase.message)),
          m.phase.retry ? h.button.onMount(retryFocus()).on("click",message.Retry({ticket:m.phase.retry})).children("Retry") : null)
        case "Home": return h.section(h.h1("Project desk"),
          h.a.attr("href", routes.print(routes.Project({params:{id:41}}))).children("Open coastal survey"))
        case "Open": {
          const {record:r, downloadUrl} = m.phase.value
          const inActivity = m.route._tag === "Activity"
          return h.article(h.h1(r.title),
            h.nav.attr("aria-label","Project sections").children(
              h.a.attr("href",routes.print(routes.Project({params:{id:r.id}}))).attr("aria-current",inActivity?"false":"page").children("Overview"),
              h.a.attr("href",routes.print(routes.Activity({params:{id:r.id}}))).attr("aria-current",inActivity?"page":"false").children("Activity")
            ),
            inActivity ? h.section(h.h2("Activity log"), h.ul(r.activity.map(item => h.li(item)))) :
              h.section(h.h2("Overview"), h.p("Owner: " + r.owner)),
            h.a.attr("href",downloadUrl).attr("download","project-"+r.id+".json").children("Download record"))
        }
      }
    }
    return h.section(h.header(h.a.attr("href", routes.print(routes.Home())).attr("data-desk-home","").children("All projects")), content())
  }
})
const container = document.getElementById("app")
if (!container) throw Error("The page needs a main element with id=app")
Effect.runFork(Effect.scoped(Effect.gen(function*(){
  const session = yield* connect
  yield* BrowserHost.mountEffect(screen, Router.props(routes), container).pipe(
    Effect.provideService(DeskSession, session),
    Effect.provide(RetryRead.toLayer(Effect.succeed(({ticket}) =>
      Effect.asVoid(session.refresh(ticket, {timeout:"5 seconds"}))))))
  yield* Effect.never
})).pipe(Effect.provide(BrowserRouter.layer({routes}))))
