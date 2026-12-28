import assert from "node:assert/strict"
import { createServer } from "node:http"
import test from "node:test"
import { consumerPeers, withFixture } from "./browser-fixture.mjs"

test("fixture closes each acquired resource on setup, visit and teardown failures", async t => {
  for (const stage of ["context", "page", "visit", "close"]) {
    const server = createServer()
    t.after(() => { if (server.listening) server.close() })
    let closes = 0
    const check = step => { if (step === stage) throw Error(stage) }
    const browser = { async newContext() {
      check("context")
      return {
        async newPage() { check("page") },
        async close() { closes++; check("close") }
      }
    } }
    await assert.rejects(withFixture(server, browser, {}, () => check("visit")), { message: stage })
    assert.equal(server.listening, false)
    assert.equal(closes, stage === "context" ? 0 : 1)
  }
})

test("consumer bundle rejects a second peer inside the linked checkout", () => {
  const inputs = {
    "node_modules/effect-ui-route-tree/dist/effect-ui.js": {},
    "node_modules/effect/index.js": {},
    "node_modules/@effect/ui/index.js": {}
  }
  let validate
  consumerPeers(import.meta.dirname).setup({ onResolve() {}, onEnd(fn) { validate = fn } })
  validate({ errors: [], metafile: { inputs } })
  for (const name of ["effect", "@effect/ui"]) {
    const nested = { ...inputs, [`node_modules/effect-ui-route-tree/node_modules/${name}/index.js`]: {} }
    assert.throws(() => validate({ errors: [], metafile: { inputs: nested } }), /Unexpected second instance/)
  }
})
