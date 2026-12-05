import assert from "node:assert/strict"
import { createServer } from "node:http"
import { cpus, platform, release, arch, totalmem } from "node:os"
import { performance } from "node:perf_hooks"
import { gzipSync, brotliCompressSync } from "node:zlib"
import { execFileSync } from "node:child_process"
import { build } from "esbuild"
import { chromium } from "playwright-core"

const mode = process.argv[2] ?? "baseline"
assert.ok(["baseline", "negative"].includes(mode), "Expected baseline or negative")
const api = new Map([
  ["/api/workspace", "Workspace"], ["/api/reports", "Reports"],
  ["/api/summary", "Summary"], ["/api/audit", "Audit"]
])
const delayMs = 20
const buildOptions = {
  bundle: true, minify: true, format: "esm", write: false, metafile: true,
  preserveSymlinks: true, jsx: "automatic", conditions: ["module", "production"],
  define: { "process.env.NODE_ENV": '"production"' }
}
// Ensure the linked checkout resolves the consumer's single pinned peer installation.
const consumerPeers = { name: "consumer-peers", setup(builder) {
  builder.onResolve({ filter: /^(effect|@effect\/ui)(\/|$)/ }, args => {
    if (args.pluginData?.consumerPeer) return
    return builder.resolve(args.path, { kind: args.kind, resolveDir: import.meta.dirname, pluginData: { consumerPeer: true } })
  })
} }
const effect = await build({ ...buildOptions, entryPoints: ["effect-app.ts"], plugins: [consumerPeers] })
assert.ok(Object.keys(effect.metafile.inputs).includes("node_modules/effect-ui-route-tree/dist/effect-ui.js"))
for (const name of ["effect", "@effect/ui"]) {
  const inputs = Object.keys(effect.metafile.inputs).filter(path => path.includes(`node_modules/${name}/`))
  assert.ok(inputs.length > 0 && inputs.every(path => path.startsWith(`node_modules/${name}/`)), `Unexpected second instance of ${name}`)
}
const tanstack = await build({ ...buildOptions, entryPoints: ["tanstack-app.tsx"] })
const bundles = { effect: effect.outputFiles[0].contents, tanstack: tanstack.outputFiles[0].contents }
const sizes = Object.fromEntries(Object.entries(bundles).map(([name, bytes]) => [name, {
  raw: bytes.length, gzip: gzipSync(bytes).length, brotli: brotliCompressSync(bytes).length
}]))
const executablePath = process.env.CHROMIUM_EXECUTABLE ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
const browser = await chromium.launch({ executablePath, headless: true })
const evidence = { protocol: 1, mode, environment: {
  base: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  node: process.version, npm: execFileSync("npm", ["--version"], { encoding: "utf8" }).trim(),
  chromium: browser.version(), os: platform(), release: release(), arch: arch(),
  cpu: cpus()[0]?.model, logicalCpus: cpus().length, ramBytes: totalmem(),
  headless: true, network: "unthrottled loopback HTTP; 20 ms programmed response delay per API request",
  viewport: { width: 1280, height: 720 }
}, sizes, warmup: [], baseline: [], holdout: [] }
try {
  if (mode === "negative") {
    await trial("effect", "summary", true)
    assert.fail("Negative unexpectedly passed")
  }
  // Two balanced warm-up pairs excluded from inference. Alternating order within
  // each subsequent phase balances first/second position, with no adaptive stopping.
  for (const [phase, count, leaf] of [["warmup", 2, "summary"], ["baseline", 12, "summary"], ["holdout", 6, "audit"]]) {
    for (let pair = 0; pair < count; pair++) {
      const order = pair % 2 === 0 ? ["effect", "tanstack"] : ["tanstack", "effect"]
      const samples = []
      for (const engine of order) samples.push(await trial(engine, leaf, false))
      evidence[phase].push({ pair: pair + 1, order, samples })
      console.error(`${phase} pair ${pair + 1}/${count}`)
    }
  }
  console.log(JSON.stringify({ ...evidence, summaries: {
    baseline: summarize(evidence.baseline), holdout: summarize(evidence.holdout)
  } }, null, 2))
} finally { await browser.close() }

async function trial(engine, leaf, duplicate) {
  const path = `/workspace/reports/${leaf}`
  const expectedHeading = `Workspace / Reports / ${api.get(`/api/${leaf}`)}`
  const requests = [], documents = [], scripts = [], errors = []
  const clock = performance.now()
  const server = createServer((req, res) => {
    res.setHeader("cache-control", "no-store")
    const url = new URL(req.url, "http://localhost")
    if (url.pathname === "/favicon.ico") return res.writeHead(204).end()
    if (url.pathname === "/app.js") {
      scripts.push({ path: url.pathname, bytes: bundles[engine].length })
      return res.writeHead(200, { "content-type": "text/javascript" }).end(bundles[engine])
    }
    if (api.has(url.pathname)) {
      const entry = { path: url.pathname, method: req.method, startMs: performance.now() - clock, finishMs: null, closed: false }
      requests.push(entry)
      res.once("finish", () => { entry.finishMs = performance.now() - clock })
      res.once("close", () => { if (!res.writableFinished) entry.closed = true })
      setTimeout(() => res.writeHead(200, { "content-type": "text/plain" }).end(api.get(url.pathname)), delayMs)
      return
    }
    if (url.pathname !== path) return res.writeHead(404).end()
    documents.push(url.pathname)
    res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><meta charset="utf-8"><main></main>${duplicate ? '<script>fetch("/api/workspace")</script>' : ''}<script type="module" src="/app.js"></script>`)
  })
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve))
  const context = await browser.newContext({ viewport: evidence.environment.viewport, serviceWorkers: "block" })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    page.on("pageerror", error => errors.push(String(error)))
    await page.addInitScript(expected => {
      const observer = new MutationObserver(() => {
        const heading = document.querySelector("main h1")
        if (heading?.textContent !== expected) return
        performance.mark("heading-committed")
        observer.disconnect()
        requestAnimationFrame(() => requestAnimationFrame(() => performance.mark("heading-frame")))
      })
      observer.observe(document, { subtree: true, childList: true, characterData: true })
    }, expectedHeading)
    const origin = `http://127.0.0.1:${server.address().port}`
    await page.goto(origin + path, { waitUntil: "domcontentloaded" })
    const heading = page.getByRole("heading", { name: expectedHeading, exact: true })
    await heading.waitFor({ state: "visible" })
    await page.waitForFunction(() => performance.getEntriesByName("heading-frame").length === 1)
    // Both apps have rendered all three API results. Verify the physical server
    // ledger, not the router's cached state or browser request mocks.
    assert.deepEqual(requests.map(r => r.path).sort(), ["/api/workspace", "/api/reports", `/api/${leaf}`].sort(), `PHYSICAL_REQUEST_MISMATCH ${engine} ${leaf}`)
    assert.ok(requests.every(r => r.method === "GET" && r.finishMs !== null && !r.closed), "Incomplete physical request")
    assert.deepEqual(documents, [path])
    assert.deepEqual(scripts, [{ path: "/app.js", bytes: bundles[engine].length }])
    assert.deepEqual(errors, [])
    assert.equal(page.url(), origin + path)
    assert.equal(await heading.count(), 1)
    const timings = await page.evaluate(() => {
      const resources = performance.getEntriesByType("resource").map(entry => ({
        name: new URL(entry.name).pathname, startMs: entry.startTime, durationMs: entry.duration,
        transferSize: entry.transferSize, encodedBodySize: entry.encodedBodySize, decodedBodySize: entry.decodedBodySize
      }))
      return { committedMs: performance.getEntriesByName("heading-committed")[0].startTime,
        frameMs: performance.getEntriesByName("heading-frame")[0].startTime, resources }
    })
    const script = timings.resources.filter(r => r.name === "/app.js")
    assert.equal(script.length, 1)
    assert.equal(script[0].encodedBodySize, bundles[engine].length)
    assert.ok(script[0].transferSize > 0)
    for (const request of requests) assert.equal(timings.resources.filter(r => r.name === request.path && r.transferSize > 0).length, 1)
    return { engine, leaf, heading: expectedHeading, documents, scripts, requests, errors, ...timings,
      apiSpanMs: Math.max(...requests.map(r => r.finishMs)) - Math.min(...requests.map(r => r.startMs)) }
  } finally {
    await context.close()
    await new Promise(resolve => server.close(resolve))
  }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
function summarize(pairs) {
  // Deterministic paired percentile bootstrap of the median difference; small
  // samples and a single machine make these descriptive uncertainty estimates.
  return Object.fromEntries(["committedMs", "frameMs", "apiSpanMs"].map(metric => {
    const effect = pairs.map(pair => pair.samples.find(sample => sample.engine === "effect")[metric])
    const tanstack = pairs.map(pair => pair.samples.find(sample => sample.engine === "tanstack")[metric])
    const differences = effect.map((value, i) => value - tanstack[i])
    let seed = 0x5eed1234
    const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32 }
    const bootstrap = Array.from({ length: 10000 }, () => median(differences.map(() => differences[Math.floor(random() * differences.length)]))).sort((a, b) => a - b)
    return [metric, { effectMedian: median(effect), tanstackMedian: median(tanstack), pairedMedianDifference: median(differences),
      pairedBootstrap95: [bootstrap[249], bootstrap[9749]], minDifference: Math.min(...differences), maxDifference: Math.max(...differences) }]
  }))
}
