// Uses a caller-installed browser. No downloaded browsers or intercepted responses.
import assert from "node:assert/strict"
import { access, constants } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright-core"
import { preview } from "vite"
import { verifyBodies } from "./body.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))
const executablePath = process.env.CHROMIUM_EXECUTABLE
if (!executablePath) throw Error("Set CHROMIUM_EXECUTABLE to your installed Chromium or Chrome executable.")
await access(executablePath, constants.X_OK)
await access(new URL("../dist/index.html", import.meta.url)).catch(() => {
  throw Error("Build the starter first with npm run build.")
})

const server = await preview({
  root, logLevel: "silent", preview: { host: "127.0.0.1", port: 0 },
  plugins: [{
    name: "repeated-activity-labels",
    configurePreviewServer(host) {
      for (const [id, title, activity] of [
        [43, "Harbour survey", ["Planning", "Inspection", "Inspection", "Sign-off"]],
        [44, "Pier survey", ["", " \t ", " Site  visit ", "Site visit", "Activity 1"]]
      ]) {
        host.middlewares.use("/records/" + id + ".json", (_req, res) => {
          res.setHeader("Content-Type", "application/json")
          res.end(JSON.stringify({ id, title, owner: "Survey team", activity }))
        })
      }
    }
  }]
})
let browser
try {
  const origin = "http://127.0.0.1:" + server.httpServer.address().port
  browser = await chromium.launch({ executablePath })
  const page = await browser.newPage()
  page.setDefaultTimeout(8000)
  const records = []
  const errors = []
  page.on("pageerror", err => errors.push(err.message))
  page.on("response", response => {
    const url = new URL(response.url())
    if (url.origin === origin && url.pathname.startsWith("/records/")) records.push([url.pathname, response.status()])
  })
  const shown = name => page.getByRole("heading", { name, exact: true }).waitFor()
  await page.goto(origin + "/projects/41")
  await shown("Overview")
  const download = () => page.getByRole("link", { name: "Download record" }).getAttribute("href")
  const firstUrl = await download()
  assert.ok(firstUrl?.startsWith("blob:"))
  await page.getByRole("link", { name: "Activity", exact: true }).click()
  await shown("Activity log")
  assert.equal(new URL(page.url()).pathname, "/projects/41/activity")
  assert.equal(await page.getByRole("navigation", { name: "Project sections" }).locator("[aria-current=page]").textContent(), "Activity")
  await page.goBack()
  await shown("Overview")
  assert.equal(new URL(page.url()).pathname, "/projects/41")
  assert.equal(await download(), firstUrl, "The admitted parent should retain its download")
  assert.deepEqual(records, [["/records/41.json", 200]], "RETAINED_RECORD_READS: one read across tabs and Back")
  const recovery = page.getByRole("link", { name: "Return to project overview", exact: true })
  await page.goto(origin + "/projects/0")
  await shown("Project not available")
  assert.equal(records.length, 1, "A denied project must not request a record")
  const nextRecord = page.waitForResponse(response => new URL(response.url()).pathname === "/records/42.json")
  await page.goto(origin + "/projects/42")
  assert.equal((await nextRecord).status(), 404, "MISSING_RECORD_STATUS: the host must return 404, not HTML")
  await shown("Project not found")
  assert.equal(await recovery.count(), 0, "A missing project has no project recovery link")
  assert.deepEqual(records, [["/records/41.json", 200], ["/records/42.json", 404]])

  const line = "/projects/41/activity/entries/1"
  for (const [source, via, scope] of [
    [line + "?scope=team", "Overview", "team"],
    [line + "?scope=team&source=mail", "Coastal survey", "team"],
    [line + "?source=mail", "Overview", "public"],
    ["/projects/41/retired?scope=team&source=saved#summary", "Return to project overview", "team"]
  ]) {
    const start = records.length
    const search = scope === "team" ? "?scope=team" : ""
    const title = "Site visit scheduled · " + scope
    const initialHeading = via === "Return to project overview" ? "Project section not found" : title
    await page.goto(origin + source)
    await shown(initialHeading)
    const retained = await download()
    const steps = [
      [via, "/projects/41" + search, "Overview"],
      ["Activity", "/projects/41/activity" + search, "Activity log"],
      ["Site visit scheduled", line + search, title]
    ]
    for (const [name, path, heading] of steps) {
      const link = page.getByRole("link", { name, exact: true })
      assert.equal(await link.getAttribute("href"), path, name + " should carry only the declared scope")
      await link.press("Enter")
      await shown(heading)
      assert.equal(page.url(), origin + path)
      assert.equal(await download(), retained)
    }
    await page.goBack()
    await shown("Activity log")
    assert.equal(page.url(), origin + "/projects/41/activity" + search)
    await page.goBack()
    await shown("Overview")
    assert.equal(page.url(), origin + "/projects/41" + search)
    await page.goBack()
    await shown(initialHeading)
    assert.equal(page.url(), origin + source)
    assert.equal(await download(), retained)
    assert.deepEqual(records.slice(start), [["/records/41.json", 200]], "One read across project links and history")
  }

  const link = name => page.getByRole("link", { name, exact: true })

  const focused = locator => locator.evaluate(element => element === document.activeElement)
  for (const [id, project, missing, target, nextTab] of [
    [41, "Coastal survey", "activity/entries/8?scope=team", "activity?scope=team", "Site visit scheduled"],
    [41, "Coastal survey", "retired?source=saved#summary", "", "Activity"],
    [43, "Harbour survey", "activity/entries/0", "activity", "Planning"]
  ]) {
    const start = records.length
    const base = "/projects/" + id
    const destination = target ? base + "/" + target : base
    const recovery = target ? "Return to activity" : "Return to project overview"
    const section = link(target ? "Activity" : "Overview")
    const heading = target ? "Activity log" : "Overview"
    const saved = origin + base + "/" + missing
    await page.goto(saved)
    if (!target) await shown("Project section not found")
    await link(recovery).waitFor()
    const retained = await download()
    assert.equal(await link(recovery).getAttribute("href"), destination)
    for (const name of ["All projects", project, "Overview", "Activity", recovery]) {
      await page.keyboard.press("Tab")
      assert.ok(await focused(link(name)), "Tab should reach " + name)
    }
    await page.keyboard.press("Enter")
    await shown(heading)
    assert.equal(page.url(), origin + destination)
    assert.ok(await focused(section), recovery + " should focus the retained section link")
    await page.keyboard.press("Tab")
    assert.ok(await focused(link(nextTab)), "Tab after recovery should reach " + nextTab)
    await page.goBack()
    await link(recovery).waitFor()
    if (!target) await shown("Project section not found")
    assert.equal(page.url(), saved)
    assert.equal(await download(), retained)
    assert.deepEqual(records.slice(start), [["/records/" + id + ".json", 200]],
      "SECTION_RECOVERY_READS: recovery and Back retain the admitted project")
    const refresh = page.getByRole("button", { name: "Refresh project" })
    await refresh.focus()
    await page.goForward()
    await shown(heading)
    assert.ok(await focused(refresh), "History must not replay the keyboard handoff")
    await page.goBack()
    await link(recovery).click()
    await shown(heading)
    assert.equal(await focused(section), false, "Pointer recovery must not move focus to the section link")
    assert.equal(await download(), retained)
    assert.deepEqual(records.slice(start), [["/records/" + id + ".json", 200]])
  }

  const next = link("Next activity")
  const previous = link("Previous activity")
  // Hold the browser's next UI task while Chrome delivers two real Enter presses.
  // The URL changes synchronously, but the original activity links are still on screen.
  for (const [id, label, title, focus] of [
    [41, "Site visit scheduled", "Survey brief approved", "Activity"],
    [43, "Planning", "Inspection", "Next activity"]
  ]) {
    const offset = records.length
    const base = origin + "/projects/" + id + "/activity/entries/"
    const saved = base + "1?scope=team&source=saved#summary"
    await page.goto(saved)
    await shown(label + " · team")
    await next.focus()
    const retained = await download()
    await page.evaluate(() => {
      const gate = Promise.withResolvers()
      const post = scheduler.postTask.bind(scheduler)
      scheduler.postTask = (task, options) => gate.promise.then(() => post(task, options))
      const clicks = []
      const track = event => clicks.push(event.target.textContent)
      document.addEventListener("click", track, true)
      window.resumeDesk = () => {
        document.removeEventListener("click", track, true)
        delete scheduler.postTask
        gate.resolve()
        return clicks
      }
    })
    let activations
    try {
      await page.keyboard.press("Enter")
      assert.equal(page.url(), base + "2?scope=team")
      assert.equal(await page.getByRole("status").textContent(), "Activity 1 of " + (id === 41 ? 2 : 4))
      await page.keyboard.press("Enter")
    } finally {
      activations = await page.evaluate(() => window.resumeDesk())
    }
    assert.deepEqual(activations, ["Next activity"], "Enter must not reactivate the old link or its focus handoff")
    await shown(title + " · team")
    assert.equal(page.url(), base + "2?scope=team")
    assert.ok(await focused(link(focus)))
    await page.goBack()
    await shown(label + " · team")
    assert.equal(page.url(), saved)

    // WebKit can activate the new target on auto-repeat. Chrome may skip that
    // click on its own, so also check that the desk cancels the repeated key.
    await next.focus()
    await page.keyboard.down("Enter")
    await shown(title + " · team")
    assert.ok(await focused(link(focus)))
    const observed = await page.evaluateHandle(() => {
      const keys = []
      document.addEventListener("keydown", e => keys.push([e.key, e.repeat, e.defaultPrevented]), {once: true})
      return keys
    })
    // The key is still down. Repeat it, release, then immediately press again.
    await page.keyboard.press("Enter", {delay: 80})
    assert.equal(page.url(), base + "2?scope=team")
    await page.keyboard.press("Enter")
    assert.deepEqual(await observed.jsonValue(), [["Enter", true, true]], "A held Enter must not follow the new target")
    await observed.dispose()
    await page.waitForURL(id === 41 ? origin + "/projects/41/activity?scope=team" : base + "3?scope=team")
    assert.ok(await focused(link(focus)))
    await page.goBack()
    await page.waitForURL(base + "2?scope=team")
    await shown(title + " · team")
    await page.goBack()
    await shown(label + " · team")
    assert.equal(page.url(), saved)
    assert.equal(await download(), retained)
    assert.deepEqual(records.slice(offset), [["/records/" + id + ".json", 200]])
  }

  for (const scope of ["public", "team"]) {
    const start = records.length
    const search = scope === "team" ? "?scope=team" : ""
    const entry = line => "/projects/41/activity/entries/" + line + search
    if (scope === "public") {
      await page.goto(origin)
      await shown("Project desk")
      await link("Open coastal survey").press("Enter")
      await shown("Overview")
      await link("Activity").press("Enter")
    } else {
      await page.goto(origin + entry(3))
      await shown("Activity line 3 is unavailable")
      assert.equal(await previous.count(), 0)
      assert.equal(await next.count(), 0)
      await link("Return to activity").press("Enter")
    }
    await shown("Activity log")
    const retained = await download()
    const checkLine = async (line, title, present, absent, target) => {
      await shown(title + " · " + scope)
      assert.equal(page.url(), origin + entry(line))
      assert.equal(await download(), retained)
      assert.equal(await absent.count(), 0)
      assert.equal(await present.count(), 1, title + " should link directly to the adjacent activity")
      assert.equal(await present.getAttribute("href"), entry(target))
    }
    const first = () => checkLine(1, "Site visit scheduled", next, previous, 2)
    const last = () => checkLine(2, "Survey brief approved", previous, next, 1)
    await link("Site visit scheduled").press("Enter")
    await first()
    await next.press("Enter")
    await last()
    await previous.press("Enter")
    await first()
    await page.goBack()
    await last()
    await page.goForward()
    await first()
    assert.deepEqual(records.slice(start), [["/records/41.json", 200]], "Adjacent entries share the project read")
  }

  const inspection = line => origin + "/projects/43/activity/entries/" + line + "?scope=team"
  const checkInspection = async line => {
    await page.waitForURL(inspection(line))
    await shown("Inspection · team")
    await page.getByRole("status").filter({ hasText: "Activity " + line + " of 4" }).waitFor()
    assert.equal(await page.getByRole("status").textContent(), "Activity " + line + " of 4")
  }
  for (const [first, direction, step, opposite] of [[1, next, 1, previous], [4, previous, -1, next]]) {
    const reads = records.length
    await page.goto(inspection(first))
    await direction.focus()
    for (const count of [1, 2]) {
      await page.keyboard.press("Enter")
      await checkInspection(first + count * step)
      assert.ok(await focused(direction), "Inserting the other direction must not reverse keyboard focus")
    }
    await page.keyboard.press("Enter")
    await page.waitForURL(inspection(first + 3 * step))
    await shown(step > 0 ? "Sign-off · team" : "Planning · team")
    assert.ok(await focused(link("Activity")), "At the end of the list, focus returns to Activity")
    await page.keyboard.press("Tab")
    assert.ok(await focused(opposite))
    assert.deepEqual(records.slice(reads), [["/records/43.json", 200]])
  }
  const start = records.length
  await page.goto(inspection(2))
  await checkInspection(2)
  await next.press("Enter")
  await checkInspection(3)
  await page.goBack()
  await checkInspection(2)
  await previous.press("Enter")
  await shown("Planning · team")
  assert.equal(await page.getByRole("status").textContent(), "Activity 1 of 4")
  await link("Activity").press("Enter")
  await shown("Activity log")
  assert.equal(await page.getByRole("status").count(), 0)
  const rows = page.getByRole("article").getByRole("list").getByRole("link")
  assert.deepEqual(await rows.allInnerTexts(),
    ["Planning", "Inspection (2 of 4)", "Inspection (3 of 4)", "Sign-off"],
    "Repeated activities must be distinguishable before opening them")
  for (const line of [2, 3]) {
    const label = "Inspection (" + line + " of 4)"
    await link(label).press("Enter")
    await checkInspection(line)
    assert.equal(await page.title(), label + " · Harbour survey · Project desk")
    await page.goBack()
    await shown("Activity log")
  }
  assert.deepEqual(records.slice(start), [["/records/43.json", 200]])

  const activity = "/projects/44/activity"
  const labels = ["Activity 1 (1 of 5)", "Activity 2", "Site visit (3 of 5)", "Site visit (4 of 5)", "Activity 1 (5 of 5)"]
  const before = records.length
  await page.goto(origin + activity + "?scope=team")
  await shown("Activity log")
  assert.deepEqual(await rows.allInnerTexts(), labels, "Blank and visually identical activities need distinct visible names")
  const crumbs = page.getByRole("navigation", { name: "Breadcrumb" })
  for (const [index, label] of labels.entries()) {
    const path = activity + "/entries/" + (index + 1) + "?scope=team"
    assert.equal(await link(label).getAttribute("href"), path)
    await link(label).press("Enter")
    await shown(["Activity 1", "Activity 2", "Site visit", "Site visit", "Activity 1"][index] + " · team")
    assert.equal(page.url(), origin + path)
    assert.equal(await crumbs.locator("[aria-current=page]").textContent(), label)
    assert.equal(await page.title(), label + " · Pier survey · Project desk")
    await page.goBack()
    await shown("Activity log")
    assert.equal(page.url(), origin + activity + "?scope=team")
  }
  assert.deepEqual(records.slice(before), [["/records/44.json", 200]])
  assert.deepEqual(errors, [])
  await verifyBodies(root, browser)
  console.log("PROJECT_DESK_VERIFIED: direct entry, retained tabs and Back, scoped section recovery and keyboard focus, project scope across tabs and breadcrumbs, adjacent activity links and repeated labels, denied zero reads, physical 404, partial-body Back, completed-body Forward, 503, malformed JSON and same-entry project refresh")
} finally {
  try { await browser?.close() } finally { await server.close() }
}
