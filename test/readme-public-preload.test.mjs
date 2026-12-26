import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import test from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Effect } from "effect"
import { unavailable } from "effect-ui-route-tree"

const root = fileURLToPath(new URL("../", import.meta.url))

async function observe(recoverPreview, edition, statuses) {
  const requests = []
  const server = createServer((request, response) => {
    if (request.method !== "GET" || request.url !== `/previews/${edition}`) {
      requests.push({ unexpected: request.url })
      return response.writeHead(404).end()
    }
    const status = statuses[requests.length] ?? 500
    requests.push({ edition, status })
    response.writeHead(status, { "Cache-Control": "no-store" }).end(`Preview ${edition}`)
  })
  await new Promise((ready, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", ready)
  })
  try {
    const origin = `http://127.0.0.1:${server.address().port}`
    const lookup = key => Effect.tryPromise({
      try: async signal => {
        const response = await fetch(`${origin}/previews/${key}`, { signal, cache: "no-store" })
        const text = await response.text()
        if (!response.ok) throw Error(`Preview GET returned ${response.status}`)
        return text
      },
      catch: () => unavailable("Preview temporarily unavailable")
    })
    const result = await Effect.runPromise(recoverPreview(`/projects/41/report?edition=0${edition}`, lookup))
    return { result, requests }
  } finally {
    await new Promise((closed, reject) => server.close(error => error ? reject(error) : closed()))
  }
}

test("the public preload recipe keeps HTTP failure typed through a same-entry Retry", async () => {
  const readme = readFileSync(join(root, "README.md"), "utf8")
  const section = readme.split("\n## Recover after a failed public preload\n")[1]?.split("\n## ")[0]
  const recipe = section?.match(/\n```ts\n([\s\S]*?)\n```/)?.[1]
  assert.ok(recipe, "Missing public preload recovery recipe")
  const wrapped = recipe.replace("Effect, Option", "Effect, Exit, Option")
    .replace("makePublicRead(lookup,", "makePublicRead((edition: number) => Effect.exit(lookup(edition)),")
    .replace("cache.read(edition)", "cache.read(edition).pipe(Effect.flatMap(exit => Exit.isSuccess(exit) ? Effect.succeed(exit.value) : Effect.failCause(exit.cause)))")
    .replace("Option.isSome(yield* cache.readCached(edition))", "Option.getOrNull(Option.map(yield* cache.readCached(edition), exit => exit._tag))")
  assert.ok(wrapped.includes("Effect.exit(lookup(edition))") && wrapped.includes("Exit.isSuccess(exit)"))

  const dir = mkdtempSync(join(root, "dist", ".preload-recovery-"))
  try {
    const typescript = createRequire(import.meta.url).resolve("typescript/package.json")
    const tsc = resolve(dirname(typescript), JSON.parse(readFileSync(typescript, "utf8")).bin.tsc)
    const files = [["preview-recovery.mts", recipe], ["wrapped-exit.mts", wrapped]].map(([name, code]) => {
      const file = join(dir, name)
      writeFileSync(file, code + "\n")
      return file
    })
    for (const exact of [true, false]) {
      const compiled = spawnSync(process.execPath, [tsc, "--ignoreConfig", "--noEmit", "--strict",
        "--noUncheckedIndexedAccess", "--exactOptionalPropertyTypes", String(exact), "--skipLibCheck", "false",
        "--verbatimModuleSyntax", "--target", "ES2023", "--module", "NodeNext", "--moduleResolution", "NodeNext", ...files],
      { cwd: dir, encoding: "utf8", timeout: 5000 })
      assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr)
    }
    const correct = await import(pathToFileURL(files[0]).href)
    const wrong = await import(pathToFileURL(files[1]).href)
    const primary = await observe(correct.recoverPreview, 1, [503, 503, 200])
    const holdout = await observe(correct.recoverPreview, 7, [503, 200])
    const negative = await observe(wrong.recoverPreview, 1, [503, 200])
    console.log(JSON.stringify({ primary, holdout, negative }))

    const warm = { cached: false, guards: [], sameVisit: true }
    assert.deepEqual(primary, {
      result: { warm, first: "Failed", issue: "Unavailable", receipt: "Ready", last: "Ready",
        value: "Preview 1", retained: true, guards: [1, 1], sameEntry: true },
      requests: [{ edition: 1, status: 503 }, { edition: 1, status: 503 }, { edition: 1, status: 200 }]
    })
    assert.deepEqual(holdout, {
      result: { warm, first: "Ready", issue: null, receipt: null, last: "Ready",
        value: "Preview 7", retained: true, guards: [7], sameEntry: true },
      requests: [{ edition: 7, status: 503 }, { edition: 7, status: 200 }]
    })
    assert.deepEqual(negative, {
      result: { warm: { ...warm, cached: "Failure" }, first: "Failed", issue: "Unavailable", receipt: "Failed",
        last: "Failed", value: null, retained: true, guards: [1, 1], sameEntry: true },
      requests: [{ edition: 1, status: 503 }]
    })
    assert.throws(() => assert.equal(negative.result.receipt, "Ready", "PUBLIC_PRELOAD_FAILURE_RETAINED"),
      /PUBLIC_PRELOAD_FAILURE_RETAINED/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
