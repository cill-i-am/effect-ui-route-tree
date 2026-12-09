import assert from "node:assert/strict"
import { get } from "node:http"
import { Deferred, Effect } from "effect"

async function bounded(promise, milestone) {
  let timer
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error(`Timed out waiting for ${milestone}`)), 3000)
    })])
  } finally {
    clearTimeout(timer)
  }
}

const awaitGate = gate => Effect.runPromise(Deferred.await(gate))
const release = gate => Effect.runPromise(Deferred.succeed(gate, undefined))

export async function observeDisconnect(createReportServer, phase, wired) {
  const [leaving, remaining] = phase === "render" ? ["A", "B"] : ["C", "D"]
  const controls = new Map([leaving, remaining].map(id => [id, {
    entered: Deferred.makeUnsafe(), permit: Deferred.makeUnsafe(), released: Deferred.makeUnsafe(),
    socketClosed: Promise.withResolvers()
  }]))
  const live = new Set(), opened = [], closed = [], rendered = [], clients = []
  function acquire(id) {
    const control = controls.get(id)
    assert.ok(control, `Unexpected request ${id}`)
    const hold = Deferred.succeed(control.entered, undefined).pipe(Effect.andThen(Deferred.await(control.permit)))
    const render = Effect.sync(() => {
      assert.ok(live.has(id), `Render borrowed a closed report ${id}`)
      rendered.push(id)
      return `Report ${id}`
    })
    return Effect.acquireRelease(Effect.sync(() => {
      assert.ok(!live.has(id))
      opened.push(id)
      live.add(id)
      return { render: phase === "render" ? hold.pipe(Effect.andThen(render)) : render }
    }), () => Effect.sync(() => {
      assert.ok(live.delete(id), `Report ${id} released twice`)
      closed.push(id)
    }).pipe(Effect.andThen(Deferred.succeed(control.released, undefined))))
      .pipe(Effect.tap(() => phase === "acquire" ? hold : Effect.void))
  }

  const server = createReportServer(acquire)
  server.on("request", (request, response) => {
    const control = controls.get(request.url?.slice("/reports/".length))
    response.once("close", () => control?.socketClosed.resolve({
      finished: response.writableFinished, headersSent: response.headersSent
    }))
  })
  try {
    await bounded(new Promise((ready, reject) => {
      server.once("error", reject)
      server.listen(0, "127.0.0.1", ready)
    }), "server listen")
    const { port } = server.address()
    function request(id) {
      const { promise, resolve } = Promise.withResolvers()
      const client = get({ hostname: "127.0.0.1", port, path: `/reports/${id}`, agent: false }, response => {
        response.setEncoding("utf8")
        let body = ""
        response.on("data", chunk => { body += chunk })
        response.on("end", () => resolve({ status: response.statusCode, body }))
        response.on("error", error => resolve({ error: error.code }))
      })
      client.on("error", error => resolve({ error: error.code }))
      clients.push(client)
      return { client, result: promise }
    }

    const first = request(leaving), a = controls.get(leaving)
    await bounded(awaitGate(a.entered), `${leaving} held ${phase}`)
    const second = request(remaining), b = controls.get(remaining)
    await bounded(awaitGate(b.entered), `${remaining} held ${phase}`)
    first.client.destroy()
    const disconnect = await bounded(a.socketClosed.promise, `${leaving} response close`)
    assert.deepEqual(disconnect, { finished: false, headersSent: false })
    assert.deepEqual(await bounded(first.result, `${leaving} client reset`), { error: "ECONNRESET" })

    if (wired) await bounded(awaitGate(a.released), `${leaving} cleanup while work remains held`)
    const releasedWhileHeld = !live.has(leaving)
    const liveAtDisconnect = [...live]
    assert.ok(live.has(remaining), `Concurrent report ${remaining} retired prematurely`)
    assert.deepEqual(opened, [leaving, remaining])
    assert.deepEqual(closed, wired ? [leaving] : [])
    assert.deepEqual(rendered, [])

    if (!wired) {
      await release(a.permit)
      await bounded(awaitGate(a.released), `${leaving} cleanup after permit`)
      assert.deepEqual(rendered, [leaving], "Disconnected work continued when its gate was released")
    }
    await release(b.permit)
    const response = await bounded(second.result, `${remaining} HTTP response`)
    assert.deepEqual(response, { status: 200, body: `Report ${remaining}` })
    assert.deepEqual(await bounded(b.socketClosed.promise, `${remaining} response close`), { finished: true, headersSent: true })
    assert.deepEqual(closed, [leaving, remaining])
    assert.deepEqual(rendered, wired ? [remaining] : [leaving, remaining])
    return { phase, disconnect, releasedWhileHeld, liveAtDisconnect, opened, closed, rendered, response }
  } finally {
    await Promise.all([...controls.values()].map(control => release(control.permit)))
    for (const client of clients) client.destroy()
    await bounded(new Promise(resolve => {
      server.close(resolve)
      server.closeAllConnections()
    }), "server shutdown")
  }
}
