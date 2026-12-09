import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import test from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"
import { observeDisconnect } from "./node-http-disconnect-case.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))

test("the Node HTTP recipe retires only the disconnected request", async () => {
  const readme = readFileSync(join(root, "README.md"), "utf8")
  const section = readme.split("\n### Close a Node request scope on client disconnect\n")[1]?.split("\n## ")[0]
  const recipe = section?.match(/\n```ts\n([\s\S]*?)\n```/)?.[1]
  assert.ok(recipe, "Missing Node HTTP disconnect recipe")
  const unwired = recipe.replace("render, { signal: disconnect.signal }", "render")
  assert.notEqual(unwired, recipe, "The control must remove the signal from the Effect runtime")

  const dir = mkdtempSync(join(root, "dist", ".node-http-disconnect-"))
  try {
    const correctPath = join(dir, "reports.mts"), unwiredPath = join(dir, "unwired.mts")
    writeFileSync(correctPath, recipe + "\n")
    writeFileSync(unwiredPath, unwired + "\n")
    // The packed consumer supplies Node declarations without changing this package's dependencies.
    if (process.env.ROUTE_TREE_CHECK_NODE_RECIPE === "1") {
      const typescript = createRequire(import.meta.url).resolve("typescript/package.json")
      const tsc = resolve(dirname(typescript), JSON.parse(readFileSync(typescript, "utf8")).bin.tsc)
      for (const exact of [true, false]) {
        const compiled = spawnSync(process.execPath, [tsc, "--ignoreConfig", "--noEmit", "--strict",
          "--noUncheckedIndexedAccess", "--exactOptionalPropertyTypes", String(exact), "--skipLibCheck", "false",
          "--verbatimModuleSyntax", "--target", "ES2023", "--module", "NodeNext", "--moduleResolution", "NodeNext",
          "--types", "node", correctPath, unwiredPath], { cwd: dir, encoding: "utf8", timeout: 5000 })
        assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr)
        console.log(`Node HTTP recipe and control compiled with exactOptionalPropertyTypes=${exact}`)
      }
    }

    const correct = await import(pathToFileURL(correctPath).href)
    const wrong = await import(pathToFileURL(unwiredPath).href)
    const primary = await observeDisconnect(correct.createReportServer, "render", true)
    const holdout = await observeDisconnect(correct.createReportServer, "acquire", true)
    const negative = await observeDisconnect(wrong.createReportServer, "render", false)
    console.log(JSON.stringify({ primary, holdout, negative }))

    const assertRetirement = observed =>
      assert.equal(observed.releasedWhileHeld, true, "DISCONNECTED_REPORT_SCOPE_STILL_LIVE")
    assertRetirement(primary)
    assertRetirement(holdout)
    assert.throws(() => assertRetirement(negative), /DISCONNECTED_REPORT_SCOPE_STILL_LIVE/)
    assert.deepEqual(primary.liveAtDisconnect, ["B"])
    assert.deepEqual(holdout.liveAtDisconnect, ["D"])
    assert.deepEqual(negative.liveAtDisconnect, ["A", "B"])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
