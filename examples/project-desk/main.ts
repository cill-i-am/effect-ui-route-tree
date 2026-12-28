import { Command, Component, Head, Mount, Route, Router, Subscription, UiSchema } from "@effect/ui"
import { BrowserHost, BrowserRouter, Html } from "@effect/ui/html"
import { Context, Effect, Result, Stream } from "effect"
import * as S from "effect/Schema"
import { atRoute, data, define, forbidden, notFound, unavailable } from "effect-ui-route-tree"
import { RetryTicket, shareRefreshableSection } from "effect-ui-route-tree/effect-ui"

const params = { id: S.Int }
const sharedSearch = { scope: S.optionalKey(S.Literal("team")) }
const routes = Route.union({
  Home: Route.make("/"),
  Project: Route.make("/projects/:id", { params, search: sharedSearch }),
  Activity: Route.make("/projects/:id/activity", { params, search: sharedSearch }),
  ActivityLine: Route.make("/projects/:id/activity/entries/:line", { params: { ...params, line: S.Int }, search: sharedSearch }),
  ProjectMissing: Route.make("/projects/:id/*", { params, search: sharedSearch }),
  InvalidProject: Route.make("/projects/*"),
  Missing: Route.make("/*")
})
type Location = typeof routes.Type
function projectSearch(route: Location): typeof routes.cases.Project.Type.search {
  return "scope" in route.search ? { scope: route.search.scope } : {}
}
const record = S.Struct({ id: S.Int, title: S.String, owner: S.String, activity: S.Array(S.String) })
const available = S.Struct({ record, downloadUrl: S.String })
const problemFields = { message: S.String, retry: S.optionalKey(RetryTicket) }
const progressFields = { showCue: S.Boolean }
const childPhase = UiSchema.TaggedEnum({ Ready: {}, Loading: progressFields, Line: { item: S.String }, Problem: problemFields })
const phase = UiSchema.TaggedEnum({
  Loading: progressFields, Home: {}, Open: { value: available, child: childPhase }, Problem: problemFields
})
type DeskCrumb = { readonly label: string; readonly target?: typeof routes.cases.Project.Type }

function activityName(item: string, index: number) {
  return item.trim().replace(/\s+/g, " ") || "Activity " + (index + 1)
}

function activityLabels(activity: readonly string[]) {
  const items = activity.map(activityName)
  const counts = new Map<string, number>()
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1)
  if (counts.size === items.length) return items
  const numbered = (item: string, index: number) => `${item} (${index + 1} of ${items.length})`
  const labels = items.map((item, index) => counts.get(item) === 1 ? item : numbered(item, index))
  // A record can already contain a name such as "Inspection (2 of 4)".
  return new Set(labels).size === items.length ? labels : items.map(numbered)
}

function breadcrumbs(route: Location, state: typeof phase.Type): DeskCrumb[] {
  if (state._tag !== "Open") return []
  const {record} = state.value
  const child = state.child
  if (route._tag === "Project" && child._tag === "Ready") return [{label:record.title}]
  const trail: DeskCrumb[] = [{ label: record.title, target: routes.Project({params:{id:record.id}, search:projectSearch(route)}) }]
  if (route._tag === "Activity" && child._tag === "Ready") trail.push({label:"Activity"})
  if (route._tag === "ActivityLine" && child._tag === "Line") {
    trail.push({label: activityLabels(record.activity)[route.params.line - 1] ?? child.item})
  }
  return trail
}

const message = UiSchema.TaggedEnum({ RefreshProject: {}, Retry: { ticket: RetryTicket }, Settled: { route: routes, phase } })

// The fixed sample is public. A production API must enforce its own authorization.
const top = define<Location>().root("desk", () => "", () => Effect.void)
type ProjectRoute = Extract<Location, { readonly _tag: "Project" | "Activity" | "ActivityLine" | "ProjectMissing" }>
const project = define<ProjectRoute>().fromDeps(top, "project", {
  deps: route => route.params.id,
  beforeLoad: route => route.params.id > 0 ? Effect.void : Effect.fail(forbidden("Project not available")),
  load: id => Effect.gen(function*() {
    const response = yield* Effect.tryPromise({
      try: async signal => {
        // A fresh HTTP cache entry must still be revalidated when the user asks for an update.
        const res = await fetch(routes.base() + "/records/" + id + ".json", {
          signal, cache: "no-cache", headers: { Accept: "application/json" }
        })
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
const activityLine = define<typeof routes.cases.ActivityLine.Type>().child(project, "activity-line",
  r => String(r.params.line), (r, parent) => {
    const index = r.params.line - 1
    const item = parent.record.activity[index]
    return item === undefined ? Effect.fail(notFound("Activity line " + r.params.line + " is unavailable")) :
      Effect.succeed(activityName(item, index))
  })
const unknownSection = define<typeof routes.cases.ProjectMissing.Type>().child(project, "missing-section", () => "",
  () => Effect.fail(notFound("Project section not found")))
const invalidProject = define<typeof routes.cases.InvalidProject.Type>().child(top, "invalid-project", () => "",
  () => Effect.fail(notFound("Invalid project address")))
const missing = define<typeof routes.cases.Missing.Type>().child(top, "missing", () => "", () => Effect.fail(notFound("Page not found")))
const select = routes.match({
  Home: loc => atRoute(loc, top), Project: loc => atRoute(loc, overview),
  ActivityLine: loc => atRoute(loc, activityLine),
  Activity: loc => atRoute(loc, activity), ProjectMissing: loc => atRoute(loc, unknownSection),
  InvalidProject: loc => atRoute(loc, invalidProject), Missing: loc => atRoute(loc, missing)
})
const connect = shareRefreshableSection(routes, select, {pendingAfter: "80 millis"})
class DeskSession extends Context.Service<DeskSession, Effect.Success<typeof connect>>()("desk/session") {}
class RefreshProject extends Command.Service<RefreshProject>()("desk/refresh-project", {
  args: {}, success: S.Void
}) {}
class RetryRead extends Command.Service<RetryRead>()("desk/retry", {
  args: { ticket: RetryTicket }, success: S.Void
}) {}

const unmodified = (event: MouseEvent | KeyboardEvent) =>
  !event.defaultPrevented && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey

// Move keyboard focus to a retained control before the activated one disappears.
const actionFocus = Mount.make("desk/action-focus", {}, (control: HTMLElement) =>
  Effect.acquireUseRelease(Effect.sync(() => {
    const activate = (event: MouseEvent) => {
      if (!event.isTrusted || event.detail !== 0 || document.activeElement !== control) return
      if (control instanceof HTMLAnchorElement) {
        if (!unmodified(event)) return
        const sections = control.closest("article")?.querySelectorAll<HTMLAnchorElement>("nav a")
        Array.from(sections ?? []).find(link =>
          link.href === control.href || link.ariaCurrent === "location"
        )?.focus({preventScroll: true})
      } else {
        control.closest("main")?.querySelector<HTMLElement>("[data-desk-home]")?.focus({preventScroll: true})
      }
    }
    control.addEventListener("click", activate, true)
    return () => control.removeEventListener("click", activate, true)
  }), () => Effect.never, dispose => Effect.sync(dispose)).pipe(Effect.as(Component.noop)))

// The URL and focus can advance before the desk updates its links. A held
// Enter belongs to the original activation, even after the link changes.
const projectKeys = Mount.make("desk/project-keys", {}, (article: HTMLElement) =>
  Effect.acquireUseRelease(Effect.sync(() => {
    const burstMs = 16
    const bounceMs = 5
    let pending: {
      readonly source: HTMLAnchorElement
      readonly focus: Element | null
      readonly started: number
      released?: number
    } | undefined
    const follow = (event: MouseEvent) => {
      const source = event.target
      pending = event.isTrusted && event.detail === 0 && unmodified(event) &&
        source instanceof HTMLAnchorElement && !source.hasAttribute("download")
        ? { source, focus: document.activeElement, started: event.timeStamp } : undefined
    }
    const enter = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || !unmodified(event) || !pending || event.target !== pending.focus) return
      if (event.type === "keyup") {
        pending.released = event.timeStamp
        return
      }
      const { source, started, released } = pending
      const stale = article.contains(source) && source.href === location.href && source.ariaCurrent !== "page"
      // Releasing a long press must not swallow a fresh Enter on the new target.
      const bounce = released !== undefined && event.timeStamp - released < bounceMs &&
        event.timeStamp - started < burstMs
      if (event.repeat || stale || bounce) event.preventDefault()
    }
    article.addEventListener("click", follow)
    article.addEventListener("keydown", enter)
    article.addEventListener("keyup", enter)
    return () => {
      article.removeEventListener("click", follow)
      article.removeEventListener("keydown", enter)
      article.removeEventListener("keyup", enter)
    }
  }), () => Effect.never, dispose => Effect.sync(dispose)).pipe(Effect.as(Component.noop)))

const screen = Html.component({
  name: "ProjectDesk", props: S.Struct({ route: routes }), model: S.Struct({ route: routes, phase }),
  message, restore: false
}).make({
  init: ({props}) => ({ route: props.route, phase: phase.Loading({showCue:false}) }),
  update: {
    RefreshProject: $ => $.evolve({}).run(Command.asNoop(RefreshProject.make({}))),
    Retry: ($, {ticket}) => $.evolve({}).run(Command.asNoop(RetryRead.make({ticket}))),
    Settled: ($, {route, phase}) => $.evolve({route, phase})
  },
  head: ({model}) => [Head.title([...breadcrumbs(model.route,model.phase).map(c => c.label).reverse(), "Project desk"].join(" · "))],
  subscriptions: () => [Subscription.make("project-tree", Stream.unwrap(Effect.map(DeskSession, session =>
    session.changes.pipe(Stream.filter(entry => entry._tag === "Matched"), Stream.map(({snapshot}) => {
      const value = data(snapshot, project)
      const item = data(snapshot, activityLine)
      const b = snapshot.boundary
      const child = b._tag === "Failed" ? childPhase.Problem({
        message: b.issue._tag === "Redirect" ? "Redirect unavailable" : b.issue.message,
        ...(b.issue._tag === "Unavailable" && {retry: b.retry})
      }) : b._tag === "Pending" ? childPhase.Loading({showCue:b.indicator !== "waiting"}) :
        item === undefined ? childPhase.Ready() : childPhase.Line({item})
      const view = value ? phase.Open({value, child}) :
        child._tag === "Problem" ? phase.Problem(child) :
        child._tag === "Loading" ? phase.Loading(child) : phase.Home()
      return message.Settled({route:snapshot.location, phase:view})
    })))))],
  view: (h, m) => {
    const problem = (issue: { readonly message: string; readonly retry?: typeof RetryTicket.Type | undefined }, nested = false,
      recovery?: { readonly href: string; readonly label: string }) =>
      h.section(h.div.attr("role","alert").children(nested ? h.h2(issue.message) : h.h1(issue.message)),
        issue.retry ? h.button.onMount(actionFocus()).on("click",message.Retry({ticket:issue.retry})).children("Retry") : null,
        recovery ? h.a.attr("href", recovery.href).onMount(actionFocus()).children(recovery.label) : null)
    const content = () => {
      switch (m.phase._tag) {
        case "Loading": return h.p.attr("role","status").children(m.phase.showCue ? "Loading project…" : "")
        case "Problem": return problem(m.phase)
        case "Home": return h.section(h.h1("Project desk"),
          h.a.attr("href", routes.print(routes.Project({params:{id:41}}))).children("Open coastal survey"))
        case "Open": {
          const {record:r, downloadUrl} = m.phase.value
          const inActivity = m.route._tag === "Activity"
          const activityCurrent = inActivity ? "page" : m.route._tag === "ActivityLine" ? "location" : "false"
          const search = projectSearch(m.route)
          const overviewHref = routes.print(routes.Project({params:{id:r.id}, search}))
          const activityHref = routes.print(routes.Activity({params:{id:r.id}, search}))
          const recovery = m.route._tag === "ProjectMissing" ? {href:overviewHref, label:"Return to project overview"} :
            m.route._tag === "ActivityLine" ? {href:activityHref, label:"Return to activity"} : undefined
          const rowHref = (line: number) => routes.print(routes.ActivityLine({params: { id:r.id, line }, search}))
          const line = m.route._tag === "ActivityLine" && m.phase.child._tag === "Line" ? m.route.params.line : undefined
          const adjacent = (direction: "Previous" | "Next", target: number) => {
            const link = h.a.attr("href",rowHref(target))
            const disappears = target === 1 || target === r.activity.length
            return h.li.key(direction).children(
              (disappears ? link.onMount(actionFocus()) : link).children(direction + " activity")
            )
          }
          return h.article.onMount(projectKeys()).children(h.h1(r.title),
            h.nav.attr("aria-label","Project sections").children(
              h.a.attr("href",overviewHref).attr("aria-current",m.route._tag==="Project"?"page":"false").children("Overview"),
              h.a.attr("href",activityHref).attr("aria-current",activityCurrent).children("Activity")
            ),
            m.phase.child._tag === "Problem" ? problem(m.phase.child, true, recovery) :
              m.phase.child._tag === "Loading" ? h.p.attr("role","status").children(m.phase.child.showCue ? "Loading section…" : "") :
              m.phase.child._tag === "Line" ? h.h2(m.phase.child.item + " · " + (search.scope ?? "public")) :
              inActivity ? h.section(h.h2("Activity log"),
                r.activity.length === 0 ? h.p("No activity yet.") :
                  h.ul(activityLabels(r.activity).map((label,index) => h.li(h.a.attr("href",rowHref(index+1)).children(label))))) :
              h.section(h.h2("Overview"), h.p("Owner: " + r.owner)),
            line !== undefined ? h.p.attr("role","status").children("Activity " + line + " of " + r.activity.length) : null,
            line !== undefined && r.activity.length > 1 ? h.nav.attr("aria-label","Activity entries").children(
              h.ul(
                line > 1 ? adjacent("Previous",line - 1) : null,
                line < r.activity.length ? adjacent("Next",line + 1) : null
              )
            ) : null,
            h.button.onMount(actionFocus()).on("click",message.RefreshProject()).children("Refresh project"),
            h.a.attr("href",downloadUrl).attr("download","project-"+r.id+".json").children("Download record"))
        }
      }
    }
    const trail = breadcrumbs(m.route,m.phase)
    const crumbs = trail.length ? h.nav.attr("aria-label","Breadcrumb").children(h.ol(trail.map(c =>
      h.li(c.target ? h.a.attr("href",routes.print(c.target)).children(c.label) :
        h.span.attr("aria-current","page").children(c.label))))) : null
    return h.section(h.header(h.a.attr("href", routes.print(routes.Home())).attr("data-desk-home","").children("All projects")), crumbs, content())
  }
})
const container = document.getElementById("app")
if (!container) throw Error("The page needs a main element with id=app")
// Vite supplies a path such as /team/desk/. Plain root hosts can omit it.
const mount = container.dataset.routeBase
const base = mount?.startsWith("/") ? mount.replace(/\/$/, "") : ""
Effect.runFork(Effect.scoped(Effect.gen(function*(){
  const session = yield* connect
  yield* BrowserHost.mountEffect(screen, Router.props(routes), container).pipe(
    Effect.provideService(DeskSession, session),
    Effect.provide(RefreshProject.toLayer(Effect.succeed(() =>
      Effect.asVoid(session.refresh(project.id, {timeout:"5 seconds"}))))),
    Effect.provide(RetryRead.toLayer(Effect.succeed(({ticket}) =>
      Effect.asVoid(session.refresh(ticket, {timeout:"5 seconds"}))))))
  yield* Effect.never
})).pipe(Effect.provide(BrowserRouter.layer({routes, base}))))
