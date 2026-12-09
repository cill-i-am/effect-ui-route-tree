import { test } from "node:test"
import { reportServer } from "../examples/node-http-status.mts"
import assert from "node:assert/strict"
import { once } from "node:events"

async function exercise(reportServer) {
  const events = []
  const server = reportServer(event => events.push(event))
  const responses = []
  try {
    server.listen(0, "127.0.0.1")
    await once(server, "listening")
    const address = server.address()
    assert.ok(address && typeof address !== "string")
    for (const path of [
      "/reports/7", "/reports/404", "/reports/0", "/reports/503", "/reports/302", "/reports/504",
      "/archives/%C3%89t%C3%A9?edition=0", "/archives/%C3%89t%C3%A9?edition=2", "/unknown"
    ]) {
      const firstEvent = events.length
      const response = await fetch("http://127.0.0.1:" + address.port + path, {
        redirect: "manual", signal: AbortSignal.timeout(3000)
      })
      responses.push({
        path, status: response.status, location: response.headers.get("location"),
        body: await response.text(), events: events.slice(firstEvent)
      })
    }
    return responses
  } finally {
    if (server.listening) {
      const closed = once(server, "close")
      server.close()
      server.closeAllConnections()
      await closed
    }
  }
}

function assertResponses(responses) {
  const ready = path => ["open " + path, "render " + path, "close " + path]
  const closed = path => ["open " + path, "close " + path]
  assert.deepEqual(responses, [
    { path: "/reports/7", status: 200, location: null, body: "Report 7", events: ready("/reports/7") },
    { path: "/reports/404", status: 404, location: null, body: "Report missing", events: closed("/reports/404") },
    { path: "/reports/0", status: 403, location: null, body: "Report forbidden", events: [] },
    { path: "/reports/503", status: 503, location: null, body: "Report unavailable", events: closed("/reports/503") },
    { path: "/reports/302", status: 302, location: "/reports/7", body: "", events: closed("/reports/302") },
    { path: "/reports/504", status: 504, location: null, body: "Route readiness timed out", events: closed("/reports/504") },
    { path: "/archives/%C3%89t%C3%A9?edition=0", status: 302, location: "/archives/%C3%89t%C3%A9?edition=2",
      body: "", events: closed("/archives/%C3%89t%C3%A9?edition=0") },
    { path: "/archives/%C3%89t%C3%A9?edition=2", status: 200, location: null,
      body: "Été edition 2", events: ready("/archives/%C3%89t%C3%A9?edition=2") },
    { path: "/unknown", status: 404, location: null, body: "Unknown route", events: [] }
  ])
}

test("the Node host writes the typed route outcome and releases the request resources", { timeout: 6000 }, async () => {
  assertResponses(await exercise(reportServer))
})
