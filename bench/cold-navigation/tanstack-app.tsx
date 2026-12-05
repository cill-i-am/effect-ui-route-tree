import { createRoot } from "react-dom/client"
import { createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router"

const read = async (path: string, signal: AbortSignal) => {
  const response = await fetch(path, { signal })
  if (!response.ok) throw Error(`Read failed: ${path}`)
  return response.text()
}
const root = createRootRoute({ component: Outlet })
const workspace = createRoute({
  getParentRoute: () => root, path: "workspace",
  loader: ({ abortController }) => read("/api/workspace", abortController.signal), component: Outlet
})
const reports = createRoute({
  getParentRoute: () => workspace, path: "reports",
  loader: ({ abortController }) => read("/api/reports", abortController.signal), component: Outlet
})
function Heading({ leaf }: { leaf: string }) {
  return <h1>{workspace.useLoaderData()} / {reports.useLoaderData()} / {leaf}</h1>
}
const summary = createRoute({
  getParentRoute: () => reports, path: "summary",
  loader: ({ abortController }) => read("/api/summary", abortController.signal),
  component: () => <Heading leaf={summary.useLoaderData()} />
})
const audit = createRoute({
  getParentRoute: () => reports, path: "audit",
  loader: ({ abortController }) => read("/api/audit", abortController.signal),
  component: () => <Heading leaf={audit.useLoaderData()} />
})
const router = createRouter({ routeTree: root.addChildren([workspace.addChildren([reports.addChildren([summary, audit])])]), defaultPreload: false })
declare module "@tanstack/react-router" { interface Register { router: typeof router } }
const main = document.querySelector("main")
if (!(main instanceof HTMLElement)) throw Error("Missing fixture UI")
createRoot(main).render(<RouterProvider router={router} />)
