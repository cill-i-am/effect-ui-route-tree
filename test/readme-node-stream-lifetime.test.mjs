import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import test from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"
import { observeStreamLifetime } from "./node-stream-lifetime-case.mjs"

const root = fileURLToPath(new URL("../", import.meta.url))

test("the Node streaming recipe owns a lazy body through disconnect, EOF and producer failure", async () => {
  const readme = readFileSync(join(root, "README.md"), "utf8")
  const section = readme.split("\n### Send a lazy route body through Node HTTP\n")[1]?.split("\n### ")[0]
  const recipe = section?.match(/\n```ts\n([\s\S]*?)\n```/)?.[1]
  assert.ok(recipe, "Missing Node streaming recipe")
  const premature = recipe.replace("Stream.unwrap(Effect.gen(function* () {", "Stream.unwrap(Effect.scoped(Effect.gen(function* () {")
    .replace("return handle.body\n    }))", "return handle.body\n    })))")
  assert.notEqual(premature, recipe, "The control must close acquisition before streaming the body")

  const dir = mkdtempSync(join(root, "dist", ".node-stream-lifetime-"))
  try {
    const correctPath = join(dir, "streamed-reports.mts"), prematurePath = join(dir, "early-scope.mts")
    writeFileSync(correctPath, recipe + "\n")
    writeFileSync(prematurePath, premature + "\n")
    // The packed consumer supplies Node declarations for the documented host.
    if (process.env.ROUTE_TREE_CHECK_NODE_RECIPE === "1") {
      const typescript = createRequire(import.meta.url).resolve("typescript/package.json")
      const tsc = resolve(dirname(typescript), JSON.parse(readFileSync(typescript, "utf8")).bin.tsc)
      for (const exact of [true, false]) {
        const compiled = spawnSync(process.execPath, [tsc, "--ignoreConfig", "--noEmit", "--strict",
          "--noUncheckedIndexedAccess", "--exactOptionalPropertyTypes", String(exact), "--skipLibCheck", "false",
          "--verbatimModuleSyntax", "--target", "ES2023", "--module", "NodeNext", "--moduleResolution", "NodeNext",
          "--types", "node", correctPath, prematurePath], { cwd: dir, encoding: "utf8", timeout: 5000 })
        assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr)
        console.log(`Node streaming recipe and control compiled with exactOptionalPropertyTypes=${exact}`)
      }
    }

    const correct = await import(pathToFileURL(correctPath).href)
    const wrong = await import(pathToFileURL(prematurePath).href)
    const primary = await observeStreamLifetime(correct.createStreamingReportServer, "disconnect")
    const holdout = await observeStreamLifetime(correct.createStreamingReportServer, "producer-failure")
    const negative = await observeStreamLifetime(wrong.createStreamingReportServer, "early-scope")
    console.log(JSON.stringify({ primary, holdout, negative }))

    const aliveAtFirst = (result, ids) =>
      assert.deepEqual(result.liveAfterFirst, ids, "LAZY_REPORT_RELEASED_BEFORE_BODY_FINISHED")
    aliveAtFirst(primary, ["A", "B"])
    assert.deepEqual(primary.exits, [["A", "Interrupted"], ["B", "Success"]])
    assert.deepEqual(primary.borrowed, ["live:B"])
    aliveAtFirst(holdout, ["C"])
    assert.deepEqual(holdout.exits, [["C", "Failed"]])
    assert.deepEqual(holdout.borrowed, ["live:C"])
    assert.throws(() => aliveAtFirst(negative, ["D"]), /LAZY_REPORT_RELEASED_BEFORE_BODY_FINISHED/)
    assert.deepEqual(negative.exits, [["D", "Failed"]])
    assert.deepEqual(negative.borrowed, ["closed:D"])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
