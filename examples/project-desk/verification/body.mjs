// Exercise HTTP/1.1 origin lifetime while the built starter owns browser history.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { setTimeout as delay } from "node:timers/promises"
import { preview } from "vite"

// Read Chrome's accessibility tree while the real boundary is still mounted.
async function checkLiveRegion(page, role, politeness, text) {
  await page.getByRole(role).filter({hasText:text}).waitFor()
  const client = await page.context().newCDPSession(page)
  try {
    const {nodes} = await client.send("Accessibility.getFullAXTree")
    const regions = nodes.filter(node => !node.ignored && node.role?.value === role)
    assert.equal(regions.length, 1)
    const [region] = regions
    assert.equal(region.properties.find(property => property.name === "live")?.value.value, politeness)
    const byId = new Map(nodes.map(node => [node.nodeId, node]))
    function containsText(node) {
      return node.name?.value === text || (node.childIds ?? []).some(id => containsText(byId.get(id)))
    }
    assert.ok(containsText(region), "The live region must contain the current message")
  } finally { await client.detach() }
}

async function verifyRefresh(page, origin, initial, changed, countReads) {
  const activity = origin + "/projects/41/activity?scope=team"
  const heading = name => page.getByRole("heading", { name, exact: true }).waitFor()
  const download = () => page.getByRole("link", { name: "Download record" }).getAttribute("href")
  const entry = () => page.evaluate(() => [location.href, history.length, history.state, performance.timeOrigin])
  await page.goto(activity)
  await heading("Activity log")
  const firstUrl = await download()
  await page.getByRole("link", { name: initial.activity[0] }).click()
  await heading(initial.activity[0] + " · team")
  assert.equal(page.url(), origin + "/projects/41/activity/entries/1?scope=team")
  assert.equal(await download(), firstUrl)
  assert.equal(countReads(), 1, "Opening a nested line must retain the project")
  const before = await entry()
  const refresh = page.getByRole("button", { name: "Refresh project", exact: true })
  assert.equal(await refresh.count(), 1, "A loaded project needs an in-place refresh action")
  await refresh.press("Enter")
  await heading(changed.activity[0] + " · team")
  await heading(changed.title)
  assert.deepEqual(await entry(), before, "Refresh must retain the document and history entry")
  assert.ok(await page.getByRole("link", { name: "All projects" }).evaluate(link => document.activeElement === link))
  const nextUrl = await download()
  assert.notEqual(nextUrl, firstUrl)
  assert.deepEqual(await page.evaluate(async url => (await fetch(url)).json(), nextUrl), changed)
  assert.equal(await page.evaluate(url => fetch(url).then(() => true, () => false), firstUrl), false,
    "The previous project download must be revoked")
  await page.goBack()
  await heading("Activity log")
  assert.equal(page.url(), activity)
  await page.getByRole("link", { name: changed.activity[0] }).waitFor()
  assert.equal(await download(), nextUrl)
  assert.equal(countReads(), 2, "Only refresh should read the record again")
}

export async function verifyBodies(root, browser) {
  const record = await readFile(new URL("../public/records/41.json", import.meta.url))
  const initial = JSON.parse(record)
  const changed = { ...initial, title: "Revised survey", activity: ["Site visit completed", ...initial.activity.slice(1)] }
  const closed = Promise.withResolvers()
  let reads, scenario, finishBody
  const server = await preview({
    root, configFile: false, logLevel: "silent", preview: { host: "127.0.0.1", port: 0 },
    plugins: [{
      name: "desk-origin-fixture",
      configurePreviewServer(host) {
        host.middlewares.use((req, res, next) => {
          if (req.url !== "/records/41.json") return next()
          reads++
          res.setHeader("Cache-Control", scenario === "refresh" ? "public, max-age=3600" : "no-store")
          res.setHeader("Content-Type", "application/json")
          if (scenario === "refresh") {
            res.end(reads === 1 ? record : JSON.stringify(changed))
          } else if (scenario === "empty") {
            res.end(JSON.stringify({ ...initial, activity: initial.activity.slice(0, reads === 1 ? 0 : 1) }))
          } else if (scenario === "partial" || (scenario === "success" && reads === 1)) {
            res.write(record.subarray(0, 1))
            if (scenario === "partial") {
              res.socket.once("close", () => closed.resolve(!res.writableEnded))
            } else {
              finishBody = () => res.end(record.subarray(1))
            }
          } else if (scenario === "503") {
            res.writeHead(503).end("{}")
          } else if (scenario === "malformed") {
            res.end("{")
          } else res.end(record)
        })
      }
    }]
  })
  const origin = "http://127.0.0.1:" + server.httpServer.address().port
  try {
    for (scenario of ["partial", "success", "503", "malformed", "refresh", "empty"]) {
      reads = 0
      const context = await browser.newContext()
      try {
        const page = await context.newPage()
        page.setDefaultTimeout(5000)
        const heading = name => page.getByRole("heading", {name, exact:true}).waitFor()
        if (scenario === "empty") {
          const activity = origin + "/projects/41/activity?scope=team"
          await page.goto(activity)
          await heading("Activity log")
          const empty = page.getByText("No activity yet.", { exact: true })
          assert.ok(await empty.isVisible(), "A loaded, empty activity log needs an explanation")
          assert.equal(await page.locator("article ul").count(), 0)
          assert.equal(reads, 1)
          await page.getByRole("button", { name: "Refresh project" }).press("Enter")
          const first = page.getByRole("link", { name: initial.activity[0], exact: true })
          const path = "/projects/41/activity/entries/1?scope=team"
          assert.equal(await first.getAttribute("href"), path)
          assert.equal(page.url(), activity)
          assert.equal(await empty.count(), 0)
          await first.press("Enter")
          await heading(initial.activity[0] + " · team")
          assert.equal(page.url(), origin + path)
          assert.equal(reads, 2, "Opening the first entry must reuse the refreshed project")
          continue
        }
        if (scenario === "refresh") {
          await verifyRefresh(page, origin, initial, changed, () => reads)
          continue
        }
        // Wait until application code has started reading the incomplete body.
        await page.addInitScript(() => {
          const json = Response.prototype.json
          Response.prototype.json = function (...args) {
            if (new URL(this.url).pathname === "/records/41.json") window.startedDeskBody = true
            return json.apply(this, args)
          }
        })
        const response = () => page.waitForResponse(r => r.url() === origin + "/records/41.json")
        await page.goto(origin)
        await heading("Project desk")
        const pending = response()
        await page.getByRole("link", {name:"Open coastal survey"}).click()
        assert.equal((await pending).status(), scenario === "503" ? 503 : 200)
        if (scenario === "partial") {
          await page.waitForFunction(() => window.startedDeskBody)
          await checkLiveRegion(page, "status", "polite", "Loading project…")
          await page.goBack()
          await heading("Project desk")
          assert.equal(new URL(page.url()).pathname, "/")
          assert.equal(await Promise.race([closed.promise, delay(2000, false, {ref:false})]), true,
            "PARTIAL_BODY_STILL_OPEN: origin socket must close before context teardown")
        } else if (scenario === "success") {
          await page.waitForFunction(() => window.startedDeskBody)
          finishBody()
          await heading("Overview")
          await page.goBack()
          await heading("Project desk")
          const forward = response()
          await page.goForward()
          assert.equal((await forward).status(), 200)
          await heading("Overview")
          assert.equal(new URL(page.url()).pathname, "/projects/41")
        } else {
          const problem = scenario === "503" ? "The record could not be loaded" : "The record was not valid JSON"
          await heading(problem)
          await checkLiveRegion(page, "alert", "assertive", problem)
        }
        assert.equal(reads, scenario === "success" ? 2 : 1)
      } finally { await context.close() }
    }
  } finally { await server.close() }
}
