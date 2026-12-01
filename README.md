a convenience layer on top of Effect UI

# Effect UI Route Tree

Give a nested route an Effect scope. A parent can admit a visit, read its data once and lend resources to its children. When the visitor leaves that branch, its finalizers run. This independent package uses Effect UI's typed routes, URL printer and browser history.

## Install from npm

Install the router with its tested Effect and Effect UI peers:

```sh
npm install effect-ui-route-tree effect@4.1.6 '@effect/ui@https://pkg.pr.new/Effect-TS/ui/@effect/ui@7bff56b'
```

## Run the working example

From this source distribution, use Node 26 and npm 11. The example installs the tarball you build here. Its lockfile pins Effect 4.1.6 and the public Effect UI snapshot at commit `7bff56b`. The snapshot reports version `0.0.0`, so keep the URL pin when installing it in another application.

```sh
npm ci
npm test
mkdir -p examples/project-desk/vendor
archive=$(npm pack --silent --pack-destination examples/project-desk/vendor)
mv "examples/project-desk/vendor/$archive" examples/project-desk/vendor/route-tree.tgz
cd examples/project-desk
npm install --package-lock-only --ignore-scripts ./vendor/route-tree.tgz
npm ci
npm run build
npm run dev
```

Open the loopback address Vite prints. Choose **Open coastal survey**, switch to **Activity**, then use Back. Both tabs share the parent's survey record and download. Visit `/projects/0` to see the guard deny the visit before a record request starts.

Open `/projects/41/retired` to see a missing section inside an existing project. **Return to project overview** uses the admitted project ID. The project record is reused when you follow the link and go Back. A missing project shows its own error without a project recovery link.

## Describe a branch

```ts
import { Route } from "@effect/ui"
import { Effect, Schema } from "effect"
import { define, forbidden } from "effect-ui-route-tree"

const params = { id: Schema.Int }
const routes = Route.union({
  Project: Route.make("/projects/:id", { params }),
  Activity: Route.make("/projects/:id/activity", { params })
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
const activity = define<typeof routes.cases.Activity.Type>().child(
  project, "activity", () => "", (_, downloadUrl) => Effect.succeed(downloadUrl)
)
const href = routes.print(routes.Activity({ params: { id: 41 } }))
```

```mermaid
flowchart LR
  URL[Typed URL] --> G{Project guard}
  G -->|admit| P[Project scope and record]
  G -->|deny| D[Denial view]
  P --> O[Overview]
  P --> A[Activity]
  P -->|leave project| F[Release download URL]
```

The complete example connects the segments to the browser with `atRoute` and `shareRefreshableSection`. Its browser check exercises direct entry, Back and Forward, an interrupted response, and distinct missing, unavailable and malformed results. The client guard controls rendering. Enforce access to private data on the server. Effect UI owns matching and browser history. This example covers a client-rendered application and makes no claim about SSR hydration or other browser engines.

See **AGENTS.md** for the public entry points and browser-check command. The example and its verification source are in `examples/project-desk/` in the source distribution.

For version PRs and reviewed npm releases, see [Maintaining the package](https://github.com/cill-i-am/effect-ui-route-tree/blob/main/MAINTAINING.md).

## License

The router and its starter are available under the [MIT License](LICENSE).
