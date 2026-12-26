a convenience layer on top of Effect UI

# Effect UI Route Tree

Give a nested route an Effect scope. A parent can admit a visit, read its data once and lend resources to its children. When the visitor leaves that branch, its finalizers run. This independent package uses Effect UI's typed routes, URL printer and browser history.

## Install from npm

From an application directory with a `package.json`, use Node 26 and npm 11 to install the published router release with its tested peers.

```sh
npm install effect-ui-route-tree effect@4.1.6 '@effect/ui@https://pkg.pr.new/Effect-TS/ui/@effect/ui@7bff56b'
```

Keep the Effect UI URL pin. The preview build reports version `0.0.0`, and the URL selects the tested snapshot. To use a router version you built locally, substitute the path to its `.tgz` for `effect-ui-route-tree` in the command.

For a first run, copy the [independent feature sections example](#embed-independent-feature-sections) into `sections.mts` in your application and run `node sections.mts`. It uses memory history and prints each section's result.

## Choose native Effect or Route Tree

Start with native Effect UI if its ownership model meets the feature's needs. Native Effect 4.2.1 exposes UI under `effect/ui` and `effect/ui/html`. This package's examples instead use the tested Effect 4.1.6 and `@effect/ui` preview `7bff56b` above; do not mix these stacks or infer support for the native 4.2.1 exports.

- **Public list and detail queries.** Native `Router.prefetch`, [`Router.awaitPrefetch`](https://github.com/Effect-TS/effect/pull/11385), and `Router.unsettled` can keep a list actionable until declared queries settle. Compare the completion's destination with the current proposed route before committing it. A native `ready` wait means settlement, not query success, data-dependent follow-up readiness, or a DOM paint. Render the query's own loading/error state and choose a timeout policy. A timed-out or interrupted wait can leave cache-owned reads running; an obsolete completion must not repaint the newer route.
- **Retained parent and dependent child.** Native keyed components, scoped Layers, and subscriptions can retain the coastal survey record across sibling visits. In native code, choose the parent and child keys separately, rerun admission for each relevant visit, and decide when denial withdraws the parent. Route Tree expresses a selected lineage with a parent key, `beforeLoad`, and a `child` or `fromDeps` loader that receives the admitted parent value. The parent loader can stay retained while its admission check runs again; a failure of that parent check withdraws the branch. See [Describe a branch](#describe-a-branch). Use ordered loaders for parent-dependent data, and opt into [independent reads](#load-independent-data-concurrently) only where the data and admission boundaries allow overlap.
- **Targeted same-entry updates.** Native scoped `Stream.switchMap` or a keyed subscription can replace one surface's attempt; the app owns its admission, command identity, receipt reservation, and supersession policy. Route Tree's live `shareRefreshableSection` provides bounded same-entry `refresh` receipts and one-use retry tickets without requiring a navigation. A redirect can still start a new visit. A `Ready` receipt reports the terminal attempt, not a paint. A `TimedOut` receipt ends the caller's wait, not the loader; later accepted refresh or scope retirement can supersede its work. Interruption can cancel a cooperative transport but cannot force a non-cooperative request to stop. See [Recover a failed nested loader](#recover-a-failed-nested-loader).

A single Route Tree observer selects **one lineage**, not two concurrently mounted sibling leaves. If Activity and Notes are both live, use native scoped work or [two Route Tree sections under an explicit shared owner](#refresh-one-of-two-live-sections). An external owner is app-owned: establish its admission policy, keep it alive until both surfaces retire, and recheck or withdraw it if its permission changes. A child refresh does not automatically recheck that external parent. Keep authorization of private data on the server in either stack. These are choices about ownership and application policy, not a general performance or feature-parity claim.

## Run Project Desk from a source checkout

Run these commands together from the root of a [source checkout](https://github.com/cill-i-am/effect-ui-route-tree). `npm test` builds Route Tree. The package check then verifies a tarball of that same build for Project Desk to install with the pinned peers.

```sh
vendor=examples/project-desk/vendor
npm ci &&
npm test &&
mkdir -p "$vendor" &&
node scripts/check-pack.mjs "$vendor" &&
mv "$vendor/candidate.tgz" "$vendor/route-tree.tgz" &&
cd examples/project-desk &&
npm install --package-lock-only --ignore-scripts ./vendor/route-tree.tgz &&
npm ci &&
npm run build &&
npm run dev
```

Open the loopback address Vite prints. Choose **Open coastal survey**, switch to **Activity**, then use Back. Both tabs share the parent's survey record and download. Visit `/projects/0` to see the guard deny the visit before a record request starts.

Open `/projects/41/retired` to see a missing section inside an existing project. **Return to project overview** uses the admitted project ID. The project record is reused when you follow the link and go Back. A missing project shows its own error without a project recovery link.

## Describe a branch

```ts
import { Route } from "@effect/ui"
import { Effect, Schema } from "effect"
import { atRoute, define, forbidden } from "effect-ui-route-tree"
import { shareRefreshableSection } from "effect-ui-route-tree/effect-ui"

const params = { id: Schema.Int }
const routes = Route.union({
  Project: Route.make("/projects/:id", { params }),
  Activity: Route.make("/projects/:id/activity/:line", {
    params: { ...params, line: Schema.Int }
  })
})
const project = define<typeof routes.Type>().fromDeps(undefined, "project", {
  deps: route => route.params.id,
  beforeLoad: route => route.params.id > 0
    ? Effect.void
    : Effect.fail(forbidden("Project not available")),
  load: id => Effect.acquireRelease(
    Effect.sync(() => URL.createObjectURL(new Blob([String(id)]))),
    url => Effect.sync(() => URL.revokeObjectURL(url))
  )
})
const activity = define<typeof routes.cases.Activity.Type>().fromDeps(project, "activity", {
  deps: route => route.params.line,
  load: (line, downloadUrl) => Effect.succeed({ line, downloadUrl })
})
const select = routes.match({
  Project: route => atRoute(route, project),
  Activity: route => atRoute(route, activity)
})
const section = shareRefreshableSection(routes, select)
const href = routes.print(routes.Activity({ params: { id: 41, line: 1 } }))
```

Use `routes.match` to narrow each decoded route before calling `atRoute`. Choosing a segment inside a single `atRoute(route, condition ? activity : project)` call loses that relationship: the `Project` case cannot be passed to the `Activity` segment. Acquire the `section` Effect in the router's scope and subscribe to the session's `changes` stream.

The project is keyed by ID and the activity by line. Moving from line 1 to line 2 reloads the child and keeps the project's download URL live. With `fromDeps`, TypeScript infers `line` from the child's `deps` and `downloadUrl` from the parent loader. Include each child-specific parameter or search value that changes what the child loads. A constant child key works when the child returns the parent's value unchanged. If you keep that key after making the child load by line, moving to line 2 can still show line 1's data.

Type a shared parent with the route union it serves and a leaf with its own case type. A parent declared for a different sibling is rejected at the child declaration, even if both siblings have identical parameter and search schemas. If TypeScript reports incompatible `parent` types or suggests adding `undefined`, look for the conflicting route `_tag` in the diagnostic; changing optionality will not fix the mismatch. The same case type checks search fields in `deps` and `beforeLoad` before you render anything.

If you extract the branch into a feature factory, call it once per mounted feature owner and return `{ select, project, activity }` together. Give `select` to the section and pass the same `project` and `activity` objects to `data` or `matchFrame`. A separately built renderer sees missing data because frame lookup uses the definition object. Rebuilding the branch in `select` can fail on the next visit when the observer sees a second definition with the same ID. Reusing the definitions keeps the matching parent eligible for retention. Each observer still acquires and releases resources in its own scope.

```mermaid
flowchart LR
  URL[Typed URL] --> G{Project guard}
  G -->|admit| P[Project scope and record]
  G -->|deny| D[Denial view]
  P --> O[Overview]
  P --> A[Activity]
  P -->|leave project| F[Release download URL]
```

The complete example runs this selection in the browser. Its browser check exercises direct entry, Back and Forward, an interrupted response, and distinct missing, unavailable and malformed results. The client guard controls rendering. Enforce access to private data on the server. Effect UI owns matching and browser history. This example covers a client-rendered application and makes no claim about SSR hydration or other browser engines.

### Load independent data concurrently

Use `define().independent(parent, id, { deps, load })` to opt in to concurrent loading of adjacent independent segments on a branch. Use it only when the loader and its optional `beforeLoad` guard do not need the parent's loaded value and the read can safely overlap other reads. Ordered segments and guards split concurrent groups. A guard must still admit its segment before that segment or its descendants start loading. Keep `child` or `fromDeps` when a loader or guard needs parent data, or when load order matters. The [cold-navigation benchmark](https://github.com/cill-i-am/effect-ui-route-tree/blob/main/bench/cold-navigation/README.md) demonstrates overlapping reads and verifies guard and dependency boundaries separately.

## Embed independent feature sections

For independently mounted features, declare each native route once in the host union, then pass each feature a `host.subset(...)` of its routes. This preserves the host's route precedence, decoded values, and base path. A separately constructed union can intentionally interpret the same URL differently; do not use one to represent ownership of the host's routes.

Each section can have its own tree, view scope, and local segment IDs. The following two sections both use `detail` as their segment ID, but the host route tags are distinct. Save the example as `sections.mts` and run `node sections.mts`:

```ts
import { Route, Router } from "@effect/ui"
import { Effect, Exit, Option, Queue, Schema, Scope, Stream } from "effect"
import { atRoute, data, define } from "effect-ui-route-tree"
import { shareSection, type SectionOutcome } from "effect-ui-route-tree/effect-ui"

const host = Route.union({
  Team: Route.make("/teams/:team/detail/:id", { params: { team: Schema.String, id: Schema.Int } }),
  Personal: Route.make("/me/detail/:id", { params: { id: Schema.Int } })
})
const teamRoutes = host.subset(["Team"]), personalRoutes = host.subset(["Personal"])
const teamDetail = define<typeof teamRoutes.Type>().fromDeps(undefined, "detail", {
  deps: route => [route.params.team, route.params.id] as const,
  load: ([, id]) => Effect.succeed(`Team ${id}`)
})
const personalDetail = define<typeof personalRoutes.Type>().fromDeps(undefined, "detail", {
  deps: route => route.params.id, load: id => Effect.succeed(`Personal ${id}`)
})
const teamRow = (event: SectionOutcome<typeof teamRoutes.Type>) => event._tag === "Outside"
  ? { tag: "Outside", host: event.location.route._tag }
  : { tag: "Matched", own: data(event.snapshot, teamDetail), other: data(event.snapshot, personalDetail) ?? null }
const personalRow = (event: SectionOutcome<typeof personalRoutes.Type>) => event._tag === "Outside"
  ? { tag: "Outside", host: event.location.route._tag }
  : { tag: "Matched", own: data(event.snapshot, personalDetail), other: data(event.snapshot, teamDetail) ?? null }

const program = Effect.gen(function* () {
  const router = yield* Router.Router, owner = yield* Effect.scope
  const teamScope = yield* Scope.fork(owner), personalScope = yield* Scope.fork(owner)
  const team = yield* shareSection(teamRoutes, route => atRoute(route, teamDetail)).pipe(Scope.provide(teamScope))
  const personal = yield* shareSection(personalRoutes, route => atRoute(route, personalDetail)).pipe(Scope.provide(personalScope))
  const a = yield* Queue.unbounded<SectionOutcome<typeof teamRoutes.Type>>()
  const b = yield* Queue.unbounded<SectionOutcome<typeof personalRoutes.Type>>()
  yield* team.changes.pipe(Stream.filter(e => e._tag === "Outside" || e.snapshot.boundary._tag === "Ready"),
    Stream.runForEach(e => Queue.offer(a, e)), Effect.forkScoped({ startImmediately: true }), Scope.provide(teamScope))
  yield* personal.changes.pipe(Stream.filter(e => e._tag === "Outside" || e.snapshot.boundary._tag === "Ready"),
    Stream.runForEach(e => Queue.offer(b, e)), Effect.forkScoped({ startImmediately: true }), Scope.provide(personalScope))
  const first = [teamRow(yield* Queue.take(a)), personalRow(yield* Queue.take(b))]
  yield* router.push(host.Personal({ params: { id: 7 } }))
  const second = [teamRow(yield* Queue.take(a)), personalRow(yield* Queue.take(b))]
  yield* Scope.close(teamScope, Exit.void)
  yield* router.push(host.Personal({ params: { id: 8 } }))
  const third = personalRow(yield* Queue.take(b))
  return { first, second, third, teamInactive: Option.isNone(yield* team.current) }
})
const result = await Effect.runPromise(program.pipe(Effect.scoped,
  Effect.provide(Router.memory({ routes: host, url: "/teams/alpha/detail/7" })), Effect.timeout("3 seconds")))
console.log(JSON.stringify(result))
```

On the team route, the personal section is `Outside`. On the personal route, the team section is `Outside`. A frame from one section is not a frame from the other, even though their local IDs match. Closing the team scope leaves the personal section active. If you combine both definitions into a single observer instead, assign distinct segment IDs within that tree. Use the `atRoute` witness with the feature's own decoded route type; pairing a sibling's segment fails type checking.

For a nested rest route such as `Route.make("/project/:id/files/*", {params: {id: Schema.Int}})`, use `route.params.id` for the parent's identity and `route.params["*"]` (a decoded string) for the file segment. The suffix may be empty, and literal siblings such as `/project/:id/files/index` take precedence. Treat the suffix as a canonical path, not an opaque record ID: the pinned native parser decodes `a%2Fb` to `a/b`, the printer removes a trailing slash (including a decoded terminal `%2F`), and malformed percent encoding returns `Option.none()`. Avoid generating file links that collide with reserved literal siblings. The [runnable rest-route example](https://github.com/cill-i-am/effect-ui-route-tree/blob/main/test/splat-case.mts) checks these cases and retained parent ownership in memory history.

## Refresh one of two live sections

For a coastal survey desk with both Activity and Notes visible, acquire the admitted project outside the two sections. The following synthetic example uses one fixed desk visit: the project and Notes are admitted once for that owner, while Activity rechecks on each refresh. In an application, open and close this outer scope with the desk's native visit (or an explicitly retained owner key). If project admission changes, retire both surfaces and re-admit the owner; do not assume an Activity recheck covers it.

Save as `desk.mts` with the package dependencies above and run `node desk.mts`:

```ts
import { Route, Router } from "@effect/ui"
import { Effect, Option, Queue, Schema, Stream } from "effect"
import { atRoute, data, define, forbidden } from "effect-ui-route-tree"
import { shareRefreshableSection, shareSection, type SectionOutcome, type SectionSession } from "effect-ui-route-tree/effect-ui"

const routes = Route.union({ Desk: Route.make("/projects/:id/desk", { params: { id: Schema.Int } }) })
type Desk = typeof routes.Type
const desk = routes.Desk({ params: { id: 41 } }), events: string[] = []
const program = Effect.gen(function* () {
  events.push("guard:project")
  if (desk.params.id !== 41) return yield* Effect.fail(forbidden("Project not available"))
  const project = yield* Effect.acquireRelease(
    Effect.sync(() => { events.push("open:project"); return { title: "Coastal survey", live: true } }),
    owner => Effect.sync(() => { owner.live = false; events.push("close:project") }))
  let allowed = true
  const load = (name: string) => Effect.acquireRelease(
    Effect.sync(() => { events.push(`open:${name}`); return `${project.title}: ${name}` }),
    () => Effect.sync(() => {
      if (!project.live) throw Error("Project closed before child")
      events.push(`close:${name}`)
    }))
  const d = define<Desk>()
  const activity = d.root("activity", () => "activity", () => load("activity"), {
    beforeLoad: () => Effect.sync(() => events.push("guard:activity")).pipe(
      Effect.andThen(allowed ? Effect.void : Effect.fail(forbidden("Activity not available"))))
  })
  const notes = d.root("notes", () => "notes", () => load("notes"), {
    beforeLoad: () => Effect.sync(() => { events.push("guard:notes") })
  })

  // Both observers must retire before the outer project scope closes.
  return yield* Effect.scoped(Effect.gen(function* () {
    const router = yield* Router.Router
    const target = yield* shareRefreshableSection(routes, route => atRoute(route, activity))
    const other = yield* shareSection(routes, route => atRoute(route, notes))
    const mount = (session: SectionSession<Desk>) => Effect.gen(function* () {
      const settled = yield* Queue.unbounded<SectionOutcome<Desk>>()
      yield* session.changes.pipe(Stream.filter(e => e._tag === "Matched" && e.snapshot.boundary._tag !== "Pending"),
        Stream.runForEach(e => Queue.offer(settled, e)), Effect.forkScoped({ startImmediately: true }))
      return settled
    })
    const activityEvents = yield* mount(target)
    yield* Queue.take(activityEvents)
    const notesEvents = yield* mount(other)
    const initialNotes = yield* Queue.take(notesEvents)
    const seq = router.location().seq
    const receipt = yield* target.refresh(activity.id, { timeout: "1 second" })
    if (receipt !== "Ready") throw Error(`Activity refresh ended: ${receipt}`)
    yield* Queue.take(activityEvents)
    allowed = false
    const denied = yield* target.refresh(activity.id, { timeout: "1 second" })
    const failure = yield* Queue.take(activityEvents)
    const notesValue = initialNotes._tag === "Matched" ? data(initialNotes.snapshot, notes) : undefined
    const currentNotes = Option.getOrUndefined(yield* other.current)
    return { receipt, denied, issue: failure._tag === "Matched" && failure.snapshot.boundary._tag === "Failed"
      ? failure.snapshot.boundary.issue._tag : null, notesValue,
      notesStable: currentNotes?._tag === "Matched" && currentNotes.snapshot.boundary._tag === "Ready" &&
        data(currentNotes.snapshot, notes) === notesValue, sameEntry: router.location().seq === seq }
  }))
})
const result = await Effect.runPromise(program.pipe(Effect.scoped,
  Effect.provide(Router.memory({ routes, url: routes.print(desk) })), Effect.timeout("3 seconds")))
console.log(JSON.stringify({ ...result, events }))
```

Activity refresh returns `Ready`, then its denied recheck returns `Failed` with `Forbidden` and no new Activity read. Notes opens once, the native sequence does not change, and both child scopes close before the project. The queue just collects settled events for the demo; render from each live section in an application. The single-lineage [nested loader recovery example](#recover-a-failed-nested-loader) shows a different case where a retained parent belongs to the tree itself.

## Mark current navigation links

Use a real anchor with `routes.print(target)` as its `href`. Effect UI's browser router handles ordinary link navigation; the anchor still has a destination for copy-link and open-in-new-tab actions. Mark an exact declared route with `aria-current="page"`. In a separate, labeled section navigation, use `aria-current="location"` on the containing section when a nested detail is current. Compare decoded section keys, not just the route tag or a pathname prefix.

If the link can belong to different feature subsets, keep the chosen codec and its target together. Narrow a tagged pair before calling `pair.codec.print(pair.target)`, or use the common host union's printer. A generic `(codec: U, target: U["Type"])` helper is insufficient when `U` is a union of possible codecs: the target might belong to a sibling that the selected codec cannot print. The narrow branch also preserves required child search and optional parent context without a cast.

Save this example as `links.mts` and run `node links.mts`. It renders three navigation states to HTML using public APIs, without starting a browser:

```ts
import { Route } from "@effect/ui"
import { Html, HtmlServer } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { atRoute, define } from "effect-ui-route-tree"
import { withRouteResult } from "effect-ui-route-tree/server"

const params = { id: Schema.Int }
const routes = Route.union({
  Project: Route.make("/projects/:id", { params }),
  Report: Route.make("/projects/:id/report", { params, search: { edition: Schema.Int } })
})
type Location = typeof routes.Type
const project = define<Location>().fromDeps(undefined, "project", {
  deps: route => route.params.id, load: Effect.succeed
})
const report = define<typeof routes.cases.Report.Type>().fromDeps(project, "report", {
  deps: route => route.search.edition, load: Effect.succeed
})
const select = routes.match({ Project: route => atRoute(route, project), Report: route => atRoute(route, report) })

const Navigation = Html.component({ name: "ProjectNavigation", props: Schema.Struct({ current: routes }),
  model: Schema.Struct({}), message: Schema.Never }).make({ init: () => ({}), update: $ => $.model, view: h => {
  const { current } = h.props
  const link = (label: string, target: Location, section = false) => {
    const marker = routes.print(current) === routes.print(target) ? "page"
      : section && current.params.id === target.params.id ? "location" : undefined
    const anchor = h.a.attr("href", routes.print(target))
    return (marker ? anchor.attr("aria-current", marker) : anchor).children(label)
  }
  return h.div(
    h.nav.attr("aria-label", "Project sections").children(
      link("Project 41", routes.Project({ params: { id: 41 } }), true),
      link("Project 42", routes.Project({ params: { id: 42 } }), true)),
    h.nav.attr("aria-label", "Report editions").children(
      link("Edition 7", routes.Report({ params: { id: 41 }, search: { edition: 7 } })),
      link("Edition 8", routes.Report({ params: { id: 41 }, search: { edition: 8 } }))))
} })

const documents = await Effect.runPromise(Effect.forEach([
  routes.Report({ params: { id: 41 }, search: { edition: 7 } }),
  routes.Report({ params: { id: 41 }, search: { edition: 8 } }),
  routes.Report({ params: { id: 42 }, search: { edition: 7 } })
], current => withRouteResult(current, select, { timeout: 500 }, result => {
  if (result._tag !== "Ready") return Effect.die(new Error(result._tag))
  return HtmlServer.renderToHtml(Navigation, { current: result.snapshot.location }).pipe(Effect.map(page => page.html))
})))
console.log(JSON.stringify(documents))
```

For project 41, the section link has `aria-current="location"`, and only the selected edition has `aria-current="page"`. For project 42, neither of project 41's edition links is current. Keep the two navigation groups separately labeled, and do not mark multiple links current within the same group. In a live view, use the observed decoded snapshot location. Decide which declared search fields define an exact destination; presentation-only search may need a narrower comparison than the full printed route. This example verifies markup, not physical browser actions.

### Carry selected search fields between routes

When a list and a detail share a filter, build the destination from the decoded source and explicitly copy only that filter. Require the destination's record identity separately. Avoid spreading the whole source search object, which can retain an old edition or draft. Use a Schema decoding default for each value that can be omitted from a canonical URL.

```ts
import {Route} from "@effect/ui"
import {Effect, Schema} from "effect"

const filter = Schema.Literals(["all", "open"]).pipe(
  Schema.withDecodingDefaultKey(Effect.succeed("all" as const))
)
const routes = Route.union({
  List: Route.make("/project/:id/list", {
    params: {id: Schema.Int}, search: {filter, edition: Schema.Int}
  }),
  Report: Route.make("/project/:id/report/:record", {
    params: {id: Schema.Int, record: Schema.String}, search: {filter, edition: Schema.Int}
  })
})
const toReport = (source: typeof routes.cases.List.Type, record: string, edition: number) =>
  routes.Report({params: {id: source.params.id, record}, search: {filter: source.search.filter, edition}})
const list = routes.List({params: {id: 7}, search: {filter: "open", edition: 9}})
console.log(routes.print(toReport(list, "A", 2)))
```

The destination is `/project/7/report/A?filter=open&edition=2`. If the filter is `all`, the native printer omits it and decoding restores `all`. Push the typed destination once; Back restores the source URL. Keep `edition` required so missing or malformed record identity cannot silently select another edition.

The [runnable search retention example](https://github.com/cill-i-am/effect-ui-route-tree/blob/main/test/search-retention-case.mts) checks both defaults and history with a nested report and a Unicode archive. In a Git checkout, after `npm ci` and `npm run build`, run `node test/search-retention-case.mts`.

For a shared filter control on several child routes, use the union's `match` to rebuild the current case with the new filter and that case's own required search fields. Print the result with the host union for a normal deep link. A parent keyed by the filter will reload when the filter changes, even when the child edition or language is unchanged. The [parent-filter example](https://github.com/cill-i-am/effect-ui-route-tree/blob/main/test/parent-filter-case.mts) checks both sibling destinations, canonical defaults, reload counts and Back, including an independent Unicode link schema.

## Provide a route-owned service

Use `define().provide` when a parent owns a service, such as a scoped project client, that its child loaders need. Supply an Effect `Layer` through `layer`. The router builds it after admission, using the parent's decoded dependency key, and releases it when the parent leaves or reloads. Children use the service directly; it is not view data passed from `data(snapshot, parent)`.

This example switches between two child routes with different typed search fields, then visits another project. Save it as `provider.mts` and run `node provider.mts`:

```ts
import { Route, Router } from "@effect/ui"
import { Context, Effect, Layer, Option, Queue, Schema, Stream } from "effect"
import { atRoute, data, define, matchFrame } from "effect-ui-route-tree"
import { shareSection, type ObservedSnapshot } from "effect-ui-route-tree/effect-ui"

const params = { id: Schema.Int }
const routes = Route.union({
  Activity: Route.make("/projects/:id/activity", { params, search: { edition: Schema.Int } }),
  Review: Route.make("/projects/:id/review", { params, search: { language: Schema.Literals(["en", "ga"]) } })
})
class ProjectSource extends Context.Service<ProjectSource, { readonly id: number }>()("ProjectSource") {}
const opened: number[] = [], closed: number[] = []
const source = define<typeof routes.Type>().provide(undefined, "project-source", {
  deps: route => route.params.id,
  layer: id => Layer.effect(ProjectSource, Effect.acquireRelease(
    Effect.sync(() => { opened.push(id); return { id } }),
    client => Effect.sync(() => { closed.push(client.id) })
  ))
})
const activity = define<typeof routes.cases.Activity.Type>().fromDeps(source, "activity", {
  deps: route => route.search.edition,
  load: edition => ProjectSource.useSync(client => `Project ${client.id} edition ${edition}`)
})
const review = define<typeof routes.cases.Review.Type>().fromDeps(source, "review", {
  deps: route => route.search.language,
  load: language => ProjectSource.useSync(client => `Project ${client.id} review ${language}`)
})
const select = routes.match({
  Activity: route => atRoute(route, activity), Review: route => atRoute(route, review)
})

const program = Effect.gen(function* () {
  const router = yield* Router.Router
  const section = yield* shareSection(routes, select)
  const ready = yield* Queue.unbounded<ObservedSnapshot<typeof routes.Type>>()
  yield* section.changes.pipe(Stream.runForEach(event =>
    event._tag === "Matched" && event.snapshot.boundary._tag === "Ready"
      ? Queue.offer(ready, event.snapshot) : Effect.void), Effect.forkScoped({ startImmediately: true }))
  const first = yield* Queue.take(ready)
  const providerAdmitted = Option.isSome(matchFrame(first, source)) && data(first, source) === undefined
  yield* router.navigate(routes.print(routes.Review({ params: first.location.params, search: { language: "ga" } })))
  const second = yield* Queue.take(ready)
  yield* router.navigate(routes.print(routes.Review({ params: { id: 42 }, search: { language: "ga" } })))
  const third = yield* Queue.take(ready)
  return { activity: data(first, activity), review: data(second, review), other: data(third, review), providerAdmitted }
})
const result = await Effect.runPromise(program.pipe(Effect.scoped,
  Effect.provide(Router.memory({ routes, url: "/projects/41/activity?edition=7" })), Effect.timeout("3 seconds")))
console.log(JSON.stringify({ ...result, opened, closed }))
```

Both `opened` and `closed` are `[41, 42]`. The first project serves both children; the second project gets its own service. Use `matchFrame` to tell whether a provider was admitted, because the provider's frame value is `void`. If a child is placed outside the provider, its Effect service requirement remains visible to TypeScript. Supply it from a different owner only if that is the intended lifetime.

Providers can also depend on an already admitted ancestor's service. For example, extend the project-source declaration above with an edition-specific provider:

```ts
import { forbidden } from "effect-ui-route-tree"

class EditionSource extends Context.Service<EditionSource, { readonly label: string }>()("EditionSource") {}
const editionSource = define<typeof routes.cases.Activity.Type>().provide(source, "edition-source", {
  deps: route => route.search.edition,
  beforeLoad: route => ProjectSource.use(client =>
    client.id === route.params.id ? Effect.void : Effect.fail(forbidden("Wrong project"))),
  layer: edition => Layer.effect(EditionSource,
    ProjectSource.useSync(client => ({ label: `${client.id}:${edition}` })))
})
```

The edition provider's guard and Layer can read `ProjectSource`. Its own `EditionSource` becomes available only after that guard succeeds and the Layer is built. A descendant can use both services in its guard or loader. If you expect a completely supplied branch, check its selection against `RouteSelection<YourRoute, never>`; a remaining service type names the missing dependency. In particular, reading a provider's own service in its guard requires that service from an earlier owner. The [runnable dependent-Layer fixture](https://github.com/cill-i-am/effect-ui-route-tree/blob/main/test/dependent-layer-case.mts) checks this boundary and child-before-parent release order for two separate branches.

## Render inside a request scope

On the server, decode the location at the host boundary, then select the route tree using `effect-ui-route-tree/server`. Use `withRouteResult` when you finish rendering inside its callback. For a response body that reads a route resource later, use `acquireRouteResult` in a fresh request scope that stays open until the host finishes or cancels that body. Do not return a lazy stream from `withRouteResult` or from a scope that ends before the body is consumed.

For a separate, opt-in hosting fixture, see the [Alchemy beta.88 buffered SSR preview](https://github.com/cill-i-am/effect-ui-route-tree/tree/main/examples/alchemy-preview). It checks the generated Worker on local workerd without a deployment or changes to the default runtime dependencies.

Closing the supplied request scope also cancels an in-progress acquisition; retry with a new request scope.

For a buffered Node response, finish rendering the body inside `withRouteResult`, then construct the response from that detached value. Route failures are tagged result values, not Effect failures: narrow the result before reading its snapshot. A failed acquisition has already released its partial route resources when the callback runs; if rendering a fallback needs resources, give it an independent scope. The [in-process response example](https://github.com/cill-i-am/effect-ui-route-tree/blob/main/test/server-fallback-case.mts) demonstrates this with Node's `Response`.

The HTTP host chooses the status. The checkout example `examples/node-http-status.mts` maps `Ready` to 200, `NotFound` to 404, `Forbidden` to 403, `Unavailable` to 503 and `TimedOut` to 504. It prints typed redirect destinations with `redirectTo`, validates that they stay on the same origin, and sends a 302 with `Location` and an empty body. After `withRouteResult` returns the buffered reply and closes the route scope, the host calls `writeHead` before `end`.

From a built checkout, run `node examples/node-http-status.mts` and open the printed loopback URL. Try `/reports/302` with a client that exposes redirects, such as `curl -i`, to see `Location: /reports/7`. Try `/reports/504` to see the route-readiness timeout.

This standalone example uses an in-process stream to demonstrate both lifetimes. Save it as `server.mts` and run `node server.mts`:

```ts
import { Effect, Stream } from "effect"
import { data, define } from "effect-ui-route-tree"
import { acquireRouteResult, withRouteResult } from "effect-ui-route-tree/server"

const releases: string[] = []
const report = define<string>().root("report", id => id, id => Effect.acquireRelease(
  Effect.sync(() => ({ id, open: true })),
  handle => Effect.sync(() => { handle.open = false; releases.push(handle.id) })
))
const render = (handle: { id: string; open: boolean }) => Effect.sync(() => {
  if (!handle.open) throw new Error("Report handle is closed")
  return `Report ${handle.id}`
})
const options = { timeout: "1 second" } as const

const buffered = withRouteResult("A", () => report, options, result => {
  if (result._tag !== "Ready") return Effect.succeed(result._tag)
  const handle = data(result.snapshot, report)
  if (!handle) return Effect.die(new Error("Missing report frame"))
  return render(handle)
})

const streamed = Effect.scoped(Effect.gen(function* () {
  const result = yield* acquireRouteResult("B", () => report, options)
  if (result._tag !== "Ready") return yield* Effect.die(new Error(result._tag))
  const handle = data(result.snapshot, report)
  if (!handle) return yield* Effect.die(new Error("Missing report frame"))
  const body = Stream.fromEffect(render(handle))
  return yield* Stream.runCollect(body)
}))

const output = await Effect.runPromise(Effect.gen(function* () {
  return { buffered: yield* buffered, streamed: yield* streamed, releases }
}))
console.log(JSON.stringify(output))
```

Expect `buffered` to be `"Report A"`, `streamed` to be `["Report B"]`, and `releases` to be `["A", "B"]`. In an HTTP adapter, let the host own the response body and its cancellation scope instead of collecting the stream as above. The timeout bounds route readiness, not response delivery. This API does not perform browser hydration or own transport cancellation.

### Send a lazy route body through Node HTTP

Acquire the route inside `Stream.unwrap` so the stream scope owns the resource through production of the final chunk. The Node host observes premature response close and aborts its per-response signal. The Effect Web adapter interrupts the producer and closes its scope. Node `pipeline` transfers chunks with backpressure and finishes the response at EOF. [Node stream pipeline](https://nodejs.org/api/stream.html#streams-promises-api)

Save as `streamed-reports.mts` with the package dependencies installed.

```ts
import { createServer } from "node:http"
import { pipeline } from "node:stream/promises"
import { Context, Effect, Stream, type Scope } from "effect"
import { data, define, type RouteIssue } from "effect-ui-route-tree"
import { acquireRouteResult } from "effect-ui-route-tree/server"

type Report = { readonly body: Stream.Stream<string, Error> }

export function createStreamingReportServer(acquire: (id: string) => Effect.Effect<Report, RouteIssue, Scope.Scope>) {
  const report = define<string>().root("report", id => id, acquire)
  return createServer((request, response) => {
    const id = /^\/reports\/([A-Z])$/.exec(request.url ?? "")?.[1]
    if (request.method !== "GET" || id === undefined) {
      response.writeHead(404).end()
      return
    }
    const disconnect = new AbortController()
    const onClose = () => { if (!response.writableFinished) disconnect.abort() }
    response.once("close", onClose)
    if (response.destroyed) onClose()
    response.setHeader("Content-Type", "text/plain; charset=utf-8")

    const body = Stream.unwrap(Effect.gen(function* () {
      const result = yield* acquireRouteResult(id, () => report, { timeout: "5 seconds" })
      if (result._tag !== "Ready") {
        response.statusCode = result._tag === "TimedOut" ? 504 : 503
        return Stream.succeed("Report unavailable\n")
      }
      const handle = data(result.snapshot, report)
      if (!handle) return yield* Effect.die(Error("Missing report frame"))
      return handle.body
    }))
    const source = Stream.toReadableStreamWith(body, Context.empty(), { signal: disconnect.signal })
    void pipeline(source, response).catch(() => response.destroy()).finally(() => response.off("close", onClose))
  })
}
```

Start the local example and request `/reports/A` on port 8080.

```sh
node --input-type=module -e '
  import { Effect, Stream } from "effect"
  import { createStreamingReportServer } from "./streamed-reports.mts"
  createStreamingReportServer(id => Effect.acquireRelease(
    Effect.succeed({ body: Stream.make(`${id}:1\n`, `${id}:2\n`) }),
    () => Effect.sync(() => console.log(`Released ${id}`))
  )).listen(8080, "127.0.0.1")
'
```

The readiness deadline covers acquisition. Set the status before writing the first chunk. Once the first chunk commits the headers, a producer failure or disconnect ends the body with that status already sent. An early scope around just `acquireRouteResult` closes the resource before a lazy chunk can use it, even when a detached first chunk reached the client.

### Stream a Web response body

If the host consumes a Web `ReadableStream`, acquire the route inside `Stream.unwrap` so the stream's scope owns the route resources. Return the resulting body from the stream-producing Effect, then use Effect's `Stream.toReadableStreamWith` with the context required by that body. For example, with no remaining services and a host-provided abort signal:

```ts
const stream = Stream.unwrap(Effect.gen(function* () {
  const result = yield* acquireRouteResult(id, select, {timeout: "1 second"})
  // Handle the route outcome before producing body chunks.
  return makeBody(result)
}))
const body = Stream.toReadableStreamWith(stream, Context.empty(), {signal})
```

Set the HTTP status, headers, and redirect handling at the host boundary before committing the response. This body pattern is for responses whose status is already determined, or for hosts that can defer committing headers until route resolution. The Web adapter interrupts the producer on reader cancellation or signal abort, and closes its scope on EOF or producer failure. Do not separately close the request scope when returning the body.

The [runnable Web stream example](https://github.com/cill-i-am/effect-ui-route-tree/blob/main/test/webstream-case.mts) exercises two concurrent requests, cancellation during a pull, normal completion, producer failure, idle abort, and an escaped closed handle. In a Git checkout, after `npm ci` and `npm run build`, run `node test/webstream-case.mts`. It uses Web stream readers in process; test your HTTP server's disconnect and abort propagation separately.

### Close a Node request scope on client disconnect

For a buffered response, attach a `ServerResponse` `close` listener before starting route work. Abort the request's Effect when `close` arrives before `writableFinished`. `writableFinished` indicates that Node flushed the response to the underlying system. [Node HTTP response events](https://nodejs.org/api/http.html#class-httpserverresponse)

Save this example as `reports.mts`. The host parses a report ID, runs one scoped render per request, and sends the buffered string after the scope closes.

```ts
import { createServer } from "node:http"
import { Effect, Exit, type Scope } from "effect"
import { data, define, type RouteIssue } from "effect-ui-route-tree"
import { withRouteResult } from "effect-ui-route-tree/server"

type Report = { readonly render: Effect.Effect<string> }

export function createReportServer(acquire: (id: string) => Effect.Effect<Report, RouteIssue, Scope.Scope>) {
  const report = define<string>().root("report", id => id, acquire)
  return createServer((request, response) => {
    const id = /^\/reports\/([A-Z])$/.exec(request.url ?? "")?.[1]
    if (request.method !== "GET" || id === undefined) {
      response.writeHead(404).end()
      return
    }
    const disconnect = new AbortController()
    const onClose = () => { if (!response.writableFinished) disconnect.abort() }
    response.once("close", onClose)
    if (response.destroyed) onClose()

    const render = withRouteResult(id, () => report, { timeout: "5 seconds" }, result => {
      if (result._tag === "TimedOut") return Effect.succeed({ status: 504, body: "Report timed out" })
      const handle = result._tag === "Ready" ? data(result.snapshot, report) : undefined
      return handle
        ? handle.render.pipe(Effect.map(body => ({ status: 200, body })))
        : Effect.succeed({ status: 503, body: "Report unavailable" })
    })
    void Effect.runPromiseExit(render, { signal: disconnect.signal }).then(exit => {
      response.off("close", onClose)
      if (disconnect.signal.aborted || response.destroyed) return
      const reply = Exit.isSuccess(exit) ? exit.value : { status: 500, body: "Render failed" }
      response.writeHead(reply.status, { "Content-Type": "text/plain; charset=utf-8" }).end(reply.body)
    })
  })
}
```

Start the example with the package dependencies installed, then request `http://127.0.0.1:8080/reports/A` from another terminal or a browser.

```sh
node --input-type=module -e '
  import { Effect } from "effect"
  import { createReportServer } from "./reports.mts"
  createReportServer(id => Effect.acquireRelease(
    Effect.succeed({ render: Effect.succeed(`Report ${id}`) }),
    () => Effect.sync(() => console.log(`Released ${id}`))
  )).listen(8080, "127.0.0.1")
'
```

The readiness deadline covers route acquisition. The abort signal covers the request Effect through acquisition and buffered rendering, so a client reset can interrupt a render even after the route is ready. For downstream fetches, pass the signal provided by `Effect.tryPromise` to `fetch`. `withRouteResult` releases the request's resources before the host sends the detached string. For a lazy body, keep its resources in the stream scope and pass the signal you created for that response into the Web body adapter above.

## Reuse a buffered public DTO on the first visit

For a versioned, immutable public record, you can avoid repeating its physical read after a buffered server render. Inside `withRouteResult`, project the record to a schema-backed public DTO. Include the exact decoded route's printed identity and the DTO's complete data key in the component props. Render with `HtmlServer.renderToHtml(..., { includeProps: true })`; the server route scope still closes when the callback finishes.

At the client boundary, decode the buffered state with the component's props schema using `HtmlHydrate.decodeProps`. Compare the printed identity and complete data key with the live decoded route. If both match, keep the public DTO for one read on that initial native visit. Discard it on a mismatched URL, key, or visit sequence. Inside the fresh route loader, consume it once or execute the normal read. Always run the client's loaders, admission checks, and resource acquisition; only the immutable public data read is reused.

The [runnable cookbook](https://github.com/cill-i-am/effect-ui-route-tree/blob/main/test/public-dto-case.mts) uses only public exports and two independent route schemas. In a fresh Git checkout, run `npm ci` to install the pinned dependencies. Then run:

```sh
npm run build
node test/public-dto-case.mts
node --test test/public-dto.test.mjs
```

On the exact route, the first client acquisition performs no additional public read. A different project or decoded language reads fresh. Later visits also read fresh; the one-shot handoff has been consumed. The fixture rejects a malformed DTO, rejects mismatched route and data identities, and verifies that a copied server frame cannot claim client ownership.

This is buffered HTML rendering and props decoding, not DOM hydration or restoration of route scopes. Never serialize route frames, leases, service handles, session data, or admission results. The native Effect UI Query hydration path is separate. Apply the same public-data freshness policy you use for any other cache; this recipe assumes immutable data identified by a complete versioned key.

## Recover a failed nested loader

When a child loader fails, the admitted parent can continue rendering. Subscribe to `shareRefreshableSection(...).changes` for the current snapshot. A `Matched` snapshot with a `Failed` boundary contains the failure's owning segment, its typed issue, and a one-use `retry` ticket. Pass the ticket itself to `section.refresh`, not the issue, ticket ID or entire branch. This retries the failing segment and its descendants without unnecessarily restarting the parent.

Save this standalone recipe as `recover.mts` in a project with the dependencies above, then run `node recover.mts` using Node 26. It uses a memory router so the behavior needs no server or browser. The queue just collects settled snapshots for the demo; an application renders them from the live subscription.

```ts
import { Route, Router } from "@effect/ui"
import { Effect, Queue, Schema, Stream } from "effect"
import { atRoute, data, define, unavailable } from "effect-ui-route-tree"
import { shareRefreshableSection, type SectionOutcome } from "effect-ui-route-tree/effect-ui"

const params = { id: Schema.Int }
const routes = Route.union({
  Project: Route.make("/projects/:id", { params }),
  Activity: Route.make("/projects/:id/activity", { params })
})
let parentReads = 0, activityReads = 0
const project = define<typeof routes.Type>().fromDeps(undefined, "project", {
  deps: route => route.params.id,
  load: id => Effect.sync(() => {
    parentReads++
    return { title: `Project ${id}` }
  })
})
const activity = define<typeof routes.cases.Activity.Type>().child(
  project, "activity", () => "", (_, record) => Effect.suspend(() =>
    ++activityReads === 1
      ? Effect.fail(unavailable("Activity temporarily unavailable"))
      : Effect.succeed(`Activity for ${record.title}`))
)
const select = routes.match({
  Project: page => atRoute(page, project),
  Activity: page => atRoute(page, activity)
})

const program = Effect.gen(function* () {
  const router = yield* Router.Router
  const section = yield* shareRefreshableSection(routes, select)
  const settled = yield* Queue.unbounded<SectionOutcome<typeof routes.Type>>()
  yield* section.changes.pipe(
    Stream.filter(event => event._tag === "Matched" && event.snapshot.boundary._tag !== "Pending"),
    Stream.runForEach(event => Queue.offer(settled, event)),
    Effect.forkScoped({ startImmediately: true })
  )
  yield* Queue.take(settled) // Project overview is ready.
  yield* router.navigate(routes.print(routes.Activity({ params: { id: 41 } })))
  const outcome = yield* Queue.take(settled)
  if (outcome._tag !== "Matched" || outcome.snapshot.boundary._tag !== "Failed") {
    throw new Error("Expected the activity failure")
  }
  const failed = outcome.snapshot.boundary
  const projectWhileFailed = data(outcome.snapshot, project)?.title
  const receipt = yield* section.refresh(failed.retry, { timeout: "1 second" })
  if (receipt !== "Ready") throw new Error(`Retry ended: ${receipt}`)
  const recovered = yield* Queue.take(settled)
  if (recovered._tag !== "Matched" || recovered.snapshot.boundary._tag !== "Ready") {
    throw new Error("Expected the recovered activity")
  }
  const stale = yield* section.refresh(failed.retry, { timeout: "1 second" })
  return {
    failure: failed.issue._tag, owner: failed.segment, projectWhileFailed, receipt,
    activity: data(recovered.snapshot, activity), parentReads, activityReads, stale
  }
})

const result = await Effect.runPromise(program.pipe(
  Effect.scoped,
  Effect.provide(Router.memory({ routes, url: "/projects/41" })),
  Effect.timeout("3 seconds")
))
console.log(JSON.stringify(result))
```

The resulting `parentReads` is `1`, `activityReads` is `2`, `receipt` is `Ready` and `stale` is `Rejected`. In a UI, render the failure and offer a deliberate retry for a recoverable issue. Use the latest ticket if another failure is published. A `Ready` receipt confirms the route attempt, not a DOM paint. `Abandoned` and `Rejected` are not new loader failures; `TimedOut` means the caller stopped waiting, not that the live view's loader was cancelled. Keep the observer scoped to the view, and let the next live snapshot determine what to render.

A loader can return both `notFound` for a known missing record and `unavailable` for a transient read failure. If TypeScript cannot infer the error union inside `Effect.suspend`, annotate the callback's return as `Effect.Effect<YourRecord, RouteIssue>`. Offer Retry only for the recoverable leaf issue. Pass its observed ticket to `section.refresh`; `refresh(leaf.id)` targets the current producer, so a delayed action captured on an older visit must not substitute a segment ID for its stale ticket. The [mixed-error recovery example](https://github.com/cill-i-am/effect-ui-route-tree/blob/main/test/leaf-repair-case.mts) checks a corrected search, a stale ticket, and a valid retry while the parent and independent notes surface remain loaded.

## Recover after a failed public preload

This recipe uses `readCached`, added in Route Tree 0.30.0. If you have an earlier release, run `npm ci` and `npm pack` in a 0.30.0 source checkout. In your application, substitute the resulting `.tgz` for `effect-ui-route-tree` in the install command above and keep the peer pins.

Pass the lookup Effect directly to `makePublicRead`. A typed failure stays in the error channel, so a failed warm leaves no retained success. Wrapping the lookup in `Effect.exit` turns a failure into an `Exit.Failure` **value** in the success channel. With a freshness window, `readCached` can then return `Some(Failure)` and subsequent reads can replay it until the entry expires, is evicted, or its owner closes. Unwrapping that value in the route loader leaves the cached entry intact.

Warm the public data from the admitted parent scope. `warm` ignores typed failures and returns no admission result. `readCached` returns `None` after a settled failure without starting a lookup. Use `read` inside the guarded loader to obtain the typed outcome. It can join a pending lookup or start a fresh one after failure. If the admitted report fails with `Unavailable`, use the current failure boundary's retry ticket. A successful retry keeps the same history entry and rechecks admission. Enforce access to private data on the server.

Save as `preview-recovery.mts` with the dependencies above and run `node preview-recovery.mts`. The synthetic coastal survey lookup fails on the warm and on the first admitted report read, then succeeds on Retry.

```ts
import { Route, Router } from "@effect/ui"
import { Effect, Option, Queue, Schema, Stream } from "effect"
import { atRoute, data, define, unavailable, type RouteIssue } from "effect-ui-route-tree"
import { shareRefreshableSection, type ObservedSnapshot } from "effect-ui-route-tree/effect-ui"
import { makePublicRead } from "effect-ui-route-tree/intent"

const params = { id: Schema.Int }
const routes = Route.union({
  List: Route.make("/projects/:id", { params }),
  Report: Route.make("/projects/:id/report", { params, search: { edition: Schema.Int } })
})
type Page = typeof routes.Type

export const recoverPreview = (href: string, lookup: (edition: number) => Effect.Effect<string, RouteIssue>) =>
  Effect.scoped(Effect.gen(function* () {
    const router = yield* Router.Router
    const target = Option.getOrThrow(routes.parse(href))
    if (target._tag !== "Report" || target.params.id !== 41) throw Error("Expected a link in project 41")
    const guards: number[] = []
    const project = define<Page>().fromDeps(undefined, "project", {
      deps: page => page.params.id, load: () => makePublicRead(lookup, { freshFor: "1 minute" })
    })
    const report = define<typeof routes.cases.Report.Type>().fromDeps(project, "report", {
      deps: page => page.search.edition,
      beforeLoad: page => Effect.sync(() => { guards.push(page.search.edition) }),
      load: (edition, cache) => cache.read(edition)
    })
    const select = routes.match({ List: page => atRoute(page, project), Report: page => atRoute(page, report) })
    const section = yield* shareRefreshableSection(routes, select)
    const settled = yield* Queue.unbounded<ObservedSnapshot<Page>>()
    yield* section.changes.pipe(Stream.runForEach(event =>
      event._tag === "Matched" && event.snapshot.boundary._tag !== "Pending"
        ? Queue.offer(settled, event.snapshot) : Effect.void), Effect.forkScoped({ startImmediately: true }))

    const cache = data(yield* Queue.take(settled), project)
    if (!cache) throw Error("Expected the admitted project")
    const edition = target.search.edition, listSeq = router.location().seq
    yield* cache.warm(edition)
    const warm = { cached: Option.isSome(yield* cache.readCached(edition)),
      guards: [...guards], sameVisit: router.location().seq === listSeq }
    yield* router.push(target)
    const first = yield* Queue.take(settled), visit = router.location().seq
    const boundary = first.boundary
    const issue = boundary._tag === "Failed" ? boundary.issue._tag : null
    const receipt = boundary._tag === "Failed" && issue === "Unavailable"
      ? yield* section.refresh(boundary.retry, { timeout: "1 second" }) : null
    const last = receipt === null ? first : yield* Queue.take(settled)
    return { warm, first: boundary._tag, issue, receipt, last: last.boundary._tag,
      value: data(last, report) ?? null, retained: Option.isSome(yield* cache.readCached(edition)),
      guards, sameEntry: router.location().seq === visit }
  })).pipe(Effect.provide(Router.memory({ routes, url: "/projects/41" })), Effect.timeout("3 seconds"))

let reads = 0
const outcome = await Effect.runPromise(recoverPreview("/projects/41/report?edition=01", edition =>
  Effect.suspend(() => ++reads <= 2 ? Effect.fail(unavailable("Preview temporarily unavailable"))
    : Effect.succeed(`Coastal survey ${edition}`))))
console.log(JSON.stringify({ ...outcome, reads }))
```

The demo reports a cache miss after warm, a typed `Unavailable` after navigation, and `Ready` after Retry. It performs three reads and two report admission checks. If the first admitted read succeeds after a failed warm, the report is ready immediately and no retry ticket is needed.

## Render the owning pending or failure boundary

When you extract a view helper, use `ObservedSnapshot` from `effect-ui-route-tree/effect-ui`. The core `Boundary` type describes the lifecycle but does not contain a Retry ticket. The observed boundary tells you which segment owns the pending work or failure, even when that segment has no admitted frame yet.

For a detail that can recover from a known temporary read failure, define a structured issue and project the observed boundary into your view model. Check both the owning segment and the reason; `Unavailable` alone can also represent an interrupted read or an unexpected defect.

```ts
import { Schema } from "effect"
import type { RouteIssue } from "effect-ui-route-tree"
import type { ObservedSnapshot, RetryTicket } from "effect-ui-route-tree/effect-ui"

export const RetryableRead = Schema.Struct({
  _tag: Schema.Literal("Unavailable"),
  reason: Schema.Literal("ReadBusy"),
  message: Schema.String
})
const isRetryableRead = Schema.is(RetryableRead)

export type BoundaryView =
  | { readonly _tag: "Ready" }
  | { readonly _tag: "Pending"; readonly segment: string; readonly indicator: "waiting" | "shown" }
  | { readonly _tag: "Failure"; readonly segment: string; readonly issue: RouteIssue }
  | { readonly _tag: "Retryable"; readonly segment: string; readonly message: string; readonly retry: RetryTicket }

export function boundaryView(boundary: ObservedSnapshot<unknown>["boundary"], detailId: string): BoundaryView {
  if (boundary._tag === "Ready") return { _tag: "Ready" }
  if (boundary._tag === "Pending") return {
    _tag: "Pending", segment: boundary.segment, indicator: boundary.indicator ?? "shown"
  }
  if (boundary.segment === detailId && isRetryableRead(boundary.issue)) return {
    _tag: "Retryable", segment: boundary.segment, message: boundary.issue.message, retry: boundary.retry
  }
  return { _tag: "Failure", segment: boundary.segment, issue: boundary.issue }
}
```

Map only your known temporary read error to `RetryableRead.make({ _tag: "Unavailable", reason: "ReadBusy", message: "Read unavailable" })` in the loader. Call `boundaryView(snapshot.boundary, detail.id)` in the observed view, and send `view.retry` to `section.refresh` only for `Retryable`. Render the parent from the same snapshot with `data(snapshot, parent)`; use `matchFrame` when an admitted frame's value can legitimately be `undefined`. Pending work in one segment does not prove that another is admitted.

If a guard and loader share a segment, their failures name the same owner. Put them in separate segments when the UI must distinguish their recovery policies. Keep authorization checks on the live route and server; a Retry ticket is not authorization.

## Show a missing nested record

Use the native host's catch-all for an unmatched URL and `notFound` for a missing record on a matched route. Render the admitted parent from the same snapshot when a child fails. Show a link back to the parent instead of offering Retry for a known missing record. The failure boundary still contains a retry ticket; the application chooses which failures to make retryable.

Save this example as `missing.mts` and run `node missing.mts` to see the three outcomes using memory history.

```ts
import { Route, Router } from "@effect/ui"
import { Effect, Queue, Schema, Stream } from "effect"
import { atRoute, data, define, notFound } from "effect-ui-route-tree"
import { shareRefreshableSection, type SectionOutcome } from "effect-ui-route-tree/effect-ui"

const host = Route.union({
  Project: Route.make("/projects/:id", { params: { id: Schema.Int } }),
  Report: Route.make("/projects/:id/report", {
    params: { id: Schema.Int }, search: { edition: Schema.Int }
  }),
  NotFound: Route.make("/*")
})
const feature = host.subset(["Project", "Report"])
const project = define<typeof feature.Type>().fromDeps(undefined, "project", {
  deps: route => route.params.id, load: id => Effect.succeed(`Project ${id}`)
})
const report = define<typeof feature.cases.Report.Type>().fromDeps(project, "report", {
  deps: route => route.search.edition,
  load: (edition, parent) => edition === 1
    ? Effect.succeed(`${parent}, report ${edition}`)
    : Effect.fail(notFound("Report not found"))
})
const select = feature.match({ Project: route => atRoute(route, project), Report: route => atRoute(route, report) })

const view = (event: SectionOutcome<typeof feature.Type>) => {
  if (event._tag === "Outside") return { view: event.location.route._tag }
  const { snapshot } = event
  if (snapshot.boundary._tag === "Failed" && snapshot.boundary.segment === report.id &&
      snapshot.boundary.issue._tag === "NotFound") return {
    view: "MissingReport", parent: data(snapshot, project), retry: false,
    back: host.print(host.Project({ params: snapshot.location.params }))
  }
  return { view: snapshot.boundary._tag }
}
const result = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const router = yield* Router.Router
  const section = yield* shareRefreshableSection(feature, select)
  const events = yield* Queue.unbounded<SectionOutcome<typeof feature.Type>>()
  yield* section.changes.pipe(Stream.filter(event => event._tag === "Outside" || event.snapshot.boundary._tag !== "Pending"),
    Stream.runForEach(event => Queue.offer(events, event)), Effect.forkScoped({ startImmediately: true }))
  const missing = view(yield* Queue.take(events))
  yield* router.navigate("/not-a-route")
  const unmatched = view(yield* Queue.take(events))
  yield* router.navigate("/projects/41/report?edition=invalid")
  const malformed = view(yield* Queue.take(events))
  return { missing, unmatched, malformed }
})).pipe(Effect.provide(Router.memory({ routes: host, url: "/projects/41/report?edition=2" })), Effect.timeout("3 seconds")))
console.log(JSON.stringify(result))
```

The missing report keeps `Project 41` and links back to `/projects/41`. Both `/not-a-route` and the malformed required `edition` reach the host's `NotFound` case on the pinned Effect UI version. Native resolution doesn't retain a separate malformed-required-search reason in that case. Render the catch-all at the host; the feature's `Outside` outcome carries no old project data.

### Compose breadcrumbs and page metadata

Derive breadcrumbs and page metadata from the same observed route snapshot as the view. Read the parent and child with `data(snapshot, segment)` and compose their head contributions with Effect UI's `Head` and `HtmlHead`. When the child is ready, use its title. When its own boundary reports `NotFound`, use a missing-record title and keep the admitted parent's breadcrumb and canonical link. If the parent is denied, omit its metadata as well as that of its child.

See the [runnable snapshot metadata example](https://github.com/cill-i-am/effect-ui-route-tree/blob/main/test/snapshot-meta-case.mts). In a Git checkout, after `npm ci` and `npm run build`, run `node test/snapshot-meta-case.mts`. It uses `HtmlHead.merge` to compose a parent title template, canonical link, and child title. The parent overview link uses its typed route printer. The example verifies the composed values in memory, not browser head updates.

Do not set the title in a loader's response callback. A superseded response may arrive after a new visit has committed. Project metadata from the winning snapshot, and choose a parent-only fallback or omit the child contribution while it is pending.

## Offer a search correction view

If the product should keep a known path open when a search field is missing or fails to decode, declare that field with `Schema.optionalKey`. Truly required fields still fall through to the native catch-all. The optional field is a product choice: narrow it before calling the record loader, and include all decoded inputs in the segment identity.

Save this example as `search-correction.mts` and run `node search-correction.mts`.

```ts
import {Route, Router} from "@effect/ui"
import {Effect, Queue, Schema, Stream} from "effect"
import {atRoute, data, define} from "effect-ui-route-tree"
import {shareRefreshableSection, type SectionOutcome} from "effect-ui-route-tree/effect-ui"

const host = Route.union({
  Report: Route.make("/report/:id", {
    params: {id: Schema.Int}, search: {edition: Schema.optionalKey(Schema.Int)}
  }),
  NotFound: Route.make("/*")
})
const feature = host.subset(["Report"])
type View = {readonly _tag: "InvalidSearch"} | {readonly _tag: "Report"; readonly title: string}
const reads: string[] = []
const readReport = (id: number, edition: number): Effect.Effect<View> => Effect.sync(() => {
  const title = `Report ${id}, edition ${edition}`
  reads.push(title)
  return {_tag: "Report", title}
})
const report = define<typeof feature.Type>().fromDeps(undefined, "report", {
  deps: route => ({id: route.params.id, edition: route.search.edition ?? null}),
  load: ({id, edition}): Effect.Effect<View> => edition === null
    ? Effect.succeed({_tag: "InvalidSearch"}) : readReport(id, edition)
})
const view = (event: SectionOutcome<typeof feature.Type>) => event._tag === "Outside"
  ? event.location.route._tag : data(event.snapshot, report)

const views = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const router = yield* Router.Router
  const section = yield* shareRefreshableSection(feature, route => atRoute(route, report))
  const events = yield* Queue.unbounded<SectionOutcome<typeof feature.Type>>()
  yield* section.changes.pipe(Stream.filter(e => e._tag === "Outside" || e.snapshot.boundary._tag === "Ready"),
    Stream.runForEach(e => Queue.offer(events, e)), Effect.forkScoped({startImmediately: true}))
  const result = [view(yield* Queue.take(events))]
  for (const url of ["/report/8?edition=2", "/report/8", "/report/7?edition=wrong", "/report/7?edition=%ZZ", "/foreign"]) {
    yield* router.navigate(url)
    result.push(view(yield* Queue.take(events)))
  }
  return result
})).pipe(Effect.provide(Router.memory({routes: host, url: "/report/7?edition=2"})), Effect.timeout("3 seconds")))
console.log(JSON.stringify({views, reads}))
```

The two valid destinations read distinct records. Missing or invalid decoded editions show `InvalidSearch` without record I/O. Invalid URL encoding such as `%ZZ` still goes to `NotFound`, as does an unmatched path. The native `Route.resolve` result exposes dropped fields in `invalid`, but live `Router.Location` does not. This view intentionally treats absent and dropped editions alike.

## Resume a blocked navigation

For an editor with unsaved changes, hold Effect UI's `router.block(key)` in the scope that owns the dirty state. A blocked navigation leaves the current route and its loaders in place. Keep the proposed typed destination, native visit sequence, and edit revision in transient view state. If the user confirms a discard or finishes saving, check that they still refer to the current editor before releasing its block and reissuing the navigation.

Save this example as `resume.mts` and run `node resume.mts` using Node 26. The memory router lets you observe the blocked and resumed navigation without a browser:

```ts
import { Route, Router } from "@effect/ui"
import { Deferred, Effect, Exit, Scope, Stream } from "effect"
import { atRoute, define } from "effect-ui-route-tree"
import { shareRefreshableSection } from "effect-ui-route-tree/effect-ui"

const routes = Route.union({ Edit: Route.make("/edit"), Review: Route.make("/review") })
const tree = define<typeof routes.Type>()
let editorReads = 0, editorReleases = 0, reviewReads = 0
const editor = tree.root("editor", () => "editor", () => Effect.acquireRelease(
  Effect.sync(() => ++editorReads), () => Effect.sync(() => ++editorReleases)
))
const review = tree.root("review", () => "review", () => Effect.sync(() => ++reviewReads))
const select = routes.match({
  Edit: page => atRoute(page, editor), Review: page => atRoute(page, review)
})

const program = Effect.gen(function* () {
  const router = yield* Router.Router
  const section = yield* shareRefreshableSection(routes, select)
  const started = yield* Deferred.make<void>()
  yield* section.changes.pipe(
    Stream.runForEach(event => event._tag === "Matched" && event.snapshot.boundary._tag === "Ready"
      ? Deferred.succeed(started, undefined) : Effect.void),
    Effect.forkScoped({ startImmediately: true })
  )
  yield* Deferred.await(started)
  const dirtyScope = yield* Scope.fork(yield* Effect.scope)
  yield* Scope.provide(router.block("editor-draft"), dirtyScope)
  let editRevision = 1
  const proposal = { from: router.location().seq, revision: editRevision, to: routes.Review() }
  const destination = routes.print(proposal.to)
  const blocked = yield* router.navigate(destination)
  const unchanged = router.location().seq === proposal.from
  const whileBlocked = { editorReads, editorReleases, reviewReads }
  if (blocked !== "blocked" || !unchanged) throw new Error("Expected a blocked navigation")

  // The user explicitly confirms discard. In a UI, read the current edit revision here.
  if (router.location().seq !== proposal.from || editRevision !== proposal.revision) {
    return { status: "Stale", editorReads, editorReleases, reviewReads }
  }
  yield* Scope.close(dirtyScope, Exit.void)
  const resumed = yield* router.navigate(destination)
  const visit = router.location().seq
  if (resumed === "blocked") throw new Error("Another owner still blocks navigation")
  if (visit === proposal.from) throw new Error("No new visit committed")
  const receipt = yield* section.awaitVisit(visit, { timeout: "1 second" })
  return { blocked, unchanged, whileBlocked, resumed, newVisit: visit !== proposal.from,
    receipt, editorReads, editorReleases, reviewReads }
})

const result = await Effect.runPromise(program.pipe(
  Effect.scoped,
  Effect.provide(Router.memory({ routes, url: "/edit" })),
  Effect.timeout("3 seconds")
))
console.log(JSON.stringify(result))
```

While blocked, `editorReads` is `1`, `editorReleases` and `reviewReads` are `0`. After the confirmed navigation, the editor releases once, the review loads once, and the new visit receives `Ready`.

In an application, a stale confirmation should close the prompt without discarding the newer edit. Release only your editor's block. If the reissued navigation returns `blocked`, another owner can still be active; there is no force option. Check that the navigation committed a different sequence before calling `awaitVisit`. A `Ready` receipt for the unchanged editor would not mean the review opened. `awaitVisit` does not start navigation, and its deadline does not cancel the destination's loader.

While a save is pending, keep the captured proposal and edit revision separate from later navigation attempts. The native `router.back` and `router.forward` commands respect an active block, but host history traversal has a different rule: Effect UI allows a quiet Back or Forward to the same route tag and pathname, even when search changes. If a decoded search field identifies the edited record, the editor can change despite the block. Retire only the outgoing editor's dirty scope, and check its visit sequence and revision again before resuming the saved proposal. Returning to the original editor with Forward does not restore the old visit sequence. The [in-process blocker fixture](https://github.com/cill-i-am/effect-ui-route-tree/blob/main/test/pending-block-case.mts) exercises both forms of traversal and a deliberately stale save.

When changing records must respect dirty-state blocking, put the edited record's identity in the pathname, for example `/projects/7/edit/2`, and reserve search for presentation changes such as `?panel=notes`. The native blocker then reverts a cross-path Back while either editor scope is dirty, but still permits same-path presentation history. The blocker fixture verifies this distinction and stale confirmation with two scopes in memory history; it does not establish an arbitrary destination predicate or browser behavior.

Effect UI also offers the `Router.blocked(key)` subscription for component models. These blocks are not a save operation or a guarantee against browser document closure. Test browser history and unload behavior separately from this memory-router example.

If an app-owned push deliberately requests Back from its native `onLeave` callback, record that one-shot intent in the callback and consume it after the push effect returns. Calling `history.go(-1)` synchronously from `onLeave` can lose an intermediate history entry on the pinned memory router. Keep the intent local to the initiating command, discard it if the command is canceled or blocked, and use `router.back` after a successful push so existing blockers still apply. Handle a blocked Back normally. The [memory-history regression](https://github.com/cill-i-am/effect-ui-route-tree/blob/main/test/pending-block.test.mjs) checks typed search and nested Unicode paths along with the direct-traversal failure. Run it from a Git checkout with `node --test test/pending-block.test.mjs` after installing dependencies and building. This recipe is for app-controlled callbacks and does not establish a general atomic navigation guarantee or browser behavior.

## Change presentation search while an editor is dirty

Native `patchSearch` can change search while a block is held. Expose a narrow application command for presentation fields only. If a search field identifies the edited record, leave it out of that command. Construct the actual patch from the allowed field, rather than passing an arbitrary object through to the router.

Save this example as `editor-panel.mts` and run `node editor-panel.mts`.

```ts
import {Route, Router} from "@effect/ui"
import {Effect, Queue, Schema, Stream} from "effect"
import {atRoute, data, define} from "effect-ui-route-tree"
import {shareRefreshableSection, type SectionOutcome} from "effect-ui-route-tree/effect-ui"

const routes = Route.union({Edit: Route.make("/edit/:id", {
  params: {id: Schema.Int}, search: {edition: Schema.Int, panel: Schema.Literals(["main", "notes"])}
})})
type Edit = typeof routes.Type
type Presentation = Pick<Edit["search"], "panel">
const changePanel = (router: Router.Router, held: Edit, patch: Presentation) =>
  router.patchSearch(held, {panel: patch.panel}, {history: "push"})
const reads: string[] = []
const editor = define<Edit>().fromDeps(undefined, "editor", {
  deps: route => ({id: route.params.id, edition: route.search.edition}),
  load: ({id, edition}) => Effect.sync(() => {
    const key = `${id}:${edition}`
    reads.push(key)
    return key
  })
})
const initial = routes.Edit({params: {id: 7}, search: {edition: 1, panel: "main"}})
const result = await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const router = yield* Router.Router
  const section = yield* shareRefreshableSection(routes, route => atRoute(route, editor))
  const events = yield* Queue.unbounded<SectionOutcome<Edit>>()
  yield* section.changes.pipe(Stream.filter(e => e._tag === "Matched" && e.snapshot.boundary._tag === "Ready"),
    Stream.runForEach(e => Queue.offer(events, e)), Effect.forkScoped({startImmediately: true}))
  yield* Queue.take(events)
  yield* router.block("editor-draft")
  const changed = yield* changePanel(router, initial, {panel: "notes"})
  const next = yield* Queue.take(events)
  if (next._tag !== "Matched") throw new Error("Expected editor")
  const other = yield* router.push(routes.Edit({params: {id: 8}, search: {edition: 1, panel: "notes"}}))
  return {changed, other, panel: next.snapshot.location.search.panel,
    edition: next.snapshot.location.search.edition, record: data(next.snapshot, editor), reads}
})).pipe(Effect.provide(Router.memory({routes, url: routes.print(initial)})), Effect.timeout("3 seconds")))
console.log(JSON.stringify(result))
```

The panel changes to `notes` without another record read. A full navigation to record 8 is blocked. The narrow command rejects an `edition` field in a patch literal and forwards only `panel` even if a wider object is supplied. This is an application command policy; it does not change native history traversal. Back or Forward within the same pathname can still change record-identifying search, so retire the old editor scope and validate outstanding confirmations as described above.

## Reuse settled public reads across search history

If Back crosses a `fromDeps` data key, the router normally acquires that child again. For a public, idempotent read whose data may be reused within a finite freshness window, acquire `makePublicRead` from `effect-ui-route-tree/intent` in the retained parent segment's scope:

```ts
const publicRead = yield* makePublicRead(readPublic, { capacity: 8, freshFor: "1 minute" })
```

Pass the handle to the child loader and call `publicRead.read(key)` after admission. The key must include every input that affects the result, such as the decoded resource ID, revision, or locale. A settled result can be reused on Back only while it is fresh, not evicted, and its cache owner remains live. Leaving the parent closes that owner's cache. With no `freshFor` option, completed reads are not retained.

For a public preview badge or other optional display, `publicRead.readCached(key)` returns `Option.some(value)` only for an already-settled retained success, and `Option.none()` for a missing, pending, expired, evicted, or failed entry. It neither starts nor joins a lookup. Like a normal cache read, inspecting a present entry updates recency. A closed owner interrupts the inspection, including an Effect prepared before closure. This is a cache observation, not a navigation result or a record of whether a particular intent ran. `warm(key)` remains best-effort; use `read(key)` when you need the typed read outcome.

Keep admission checks on the live route. Do not cache session data, permission decisions, redirects, writes, or results whose meaning depends on the navigation itself. A cached public result cannot authorize access. See the [typed search-request fixture](https://github.com/cill-i-am/effect-ui-route-tree/blob/main/test/search-request-case.mts) in the source repository for same-owner and cross-owner examples.

### Build a composite public read key

Project the decoded route to a plain record of the fields the lookup needs. With the tested Effect 4.1.6 pin, these cache keys compare by field values, not by object identity. You can recreate an equal key after decoding another URL. Treat keys as immutable once passed to the cache, and use the same projection for `warm`, `read`, and `readCached`.

Don't join free-form strings with a delimiter: shelf `coast:west` and revision `v1` would collide with shelf `coast` and revision `west:v1`. The record keeps those fields separate. Pass the fields to the lookup, which can encode them for transport independently of cache identity.

Save as `survey-previews.mts` with the dependencies above and run `node survey-previews.mts`. The two spellings of the first URL decode to the same key; changing locale or revision selects a different preview. The lookup here supplies synthetic public content.

```ts
import { Route } from "@effect/ui"
import { Effect, Option, Schema } from "effect"
import { makePublicRead } from "effect-ui-route-tree/intent"

const routes = Route.union({ Survey: Route.make("/surveys/:shelf/:revision", {
  params: { shelf: Schema.String, revision: Schema.String },
  search: { locale: Schema.Literals(["en", "ga"]) }
}) })
const keyOf = (route: typeof routes.Type) => ({
  shelf: route.params.shelf, revision: route.params.revision, locale: route.search.locale
} as const)
type PreviewKey = ReturnType<typeof keyOf>

export const readPreviews = <E, R>(paths: readonly string[], load: (key: PreviewKey) => Effect.Effect<string, E, R>) =>
  Effect.scoped(Effect.gen(function* () {
    const cache = yield* makePublicRead(load, { freshFor: "1 minute" })
    return yield* Effect.forEach(paths, path => cache.read(keyOf(Option.getOrThrow(routes.parse(path)))))
  }))

const previews = await Effect.runPromise(readPreviews([
  "/surveys/%C3%89t%C3%A9/v1?locale=ga", "/surveys/Été/%76%31?locale=ga",
  "/surveys/Été/v1?locale=en", "/surveys/Été/v2?locale=ga"
], ({ shelf, revision, locale }) => Effect.succeed(`${shelf} / ${revision} / ${locale}`)))
console.log(JSON.stringify(previews))
```

See **AGENTS.md** for the public entry points and browser-check command. The example and its verification source are in `examples/project-desk/` in the source distribution.

For version PRs and reviewed npm releases, see [Maintaining the package](https://github.com/cill-i-am/effect-ui-route-tree/blob/main/MAINTAINING.md).

## License

The router and its starter are available under the [MIT License](LICENSE).
