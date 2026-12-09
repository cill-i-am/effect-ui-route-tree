import assert from "node:assert/strict"
import { get } from "node:http"
import { Cause, Deferred, Effect, Exit, Stream } from "effect"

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

const wait = (gate, milestone) => bounded(Effect.runPromise(Deferred.await(gate)), milestone)
const release = gate => Effect.runPromise(Deferred.succeed(gate, undefined))

export async function observeStreamLifetime(createServer, scenario) {
  const ids = scenario === "disconnect" ? ["A", "B"] : [scenario === "producer-failure" ? "C" : "D"]
  const controls = new Map(ids.map(id => [id, {
    entered: Deferred.makeUnsafe(), permit: Deferred.makeUnsafe(), retired: Deferred.makeUnsafe(),
    closed: Promise.withResolvers()
  }]))
  const live = new Set(), opened = [], released = [], exits = [], borrowed = [], clients = []
  function acquire(id) {
    const control = controls.get(id)
    assert.ok(control, `Unexpected report ${id}`)
    const tail = Effect.gen(function* () {
      yield* Deferred.succeed(control.entered, undefined)
      yield* Deferred.await(control.permit)
      if (!live.has(id)) {
        borrowed.push(`closed:${id}`)
        return yield* Effect.fail(Error(`Report ${id} already released`))
      }
      borrowed.push(`live:${id}`)
      if (scenario === "producer-failure") return yield* Effect.fail(Error("Producer failed after first chunk"))
      return `${id}:2\n`
    }).pipe(Effect.onExit(exit => Effect.sync(() => {
      exits.push([id, Exit.isSuccess(exit) ? "Success" : Cause.hasInterruptsOnly(exit.cause) ? "Interrupted" : "Failed"])
    })))
    return Effect.acquireRelease(Effect.sync(() => {
      assert.ok(!live.has(id))
      live.add(id)
      opened.push(id)
      // The first line is already detached. Only the lazy tail uses the lease.
      return { body: Stream.succeed(`${id}:1\n`).pipe(Stream.concat(Stream.fromEffect(tail))) }
    }), () => Effect.sync(() => {
      assert.ok(live.delete(id), `Report ${id} released twice`)
      released.push(id)
    }).pipe(Effect.andThen(Deferred.succeed(control.retired, undefined))))
  }

  const server = createServer(acquire)
  server.on("request", (request, response) => {
    const control = controls.get(request.url?.slice("/reports/".length))
    response.once("close", () => control?.closed.resolve({
      headersSent: response.headersSent, finished: response.writableFinished, status: response.statusCode
    }))
  })
  try {
    await bounded(new Promise((ready, reject) => {
      server.once("error", reject)
      server.listen(0, "127.0.0.1", ready)
    }), "server listen")
    const { port } = server.address()
    async function request(id) {
      const first = Promise.withResolvers(), done = Promise.withResolvers()
      const client = get({ hostname: "127.0.0.1", port, path: `/reports/${id}`, agent: false }, response => {
        response.setEncoding("utf8")
        let body = ""
        response.on("data", chunk => {
          body += chunk
          if (body.includes("\n")) first.resolve({ response, body })
        })
        response.on("error", () => {})
        response.on("close", () => done.resolve({ status: response.statusCode, body, complete: response.complete }))
      })
      client.on("error", error => {
        first.reject(error)
        done.resolve({ error: error.code })
      })
      clients.push(client)
      const received = await bounded(first.promise, `${id} first HTTP line`)
      const control = controls.get(id)
      assert.equal(received.response.statusCode, 200)
      assert.equal(received.response.headers["content-type"], "text/plain; charset=utf-8")
      assert.equal(received.body, `${id}:1\n`)
      await wait(control.entered, `${id} held producer`)
      return { ...received, control, done: done.promise }
    }

    const first = await request(ids[0])
    const second = ids.length === 2 ? await request(ids[1]) : undefined
    const liveAfterFirst = [...live]
    let remaining
    if (second) {
      assert.deepEqual(liveAfterFirst, ids)
      first.response.destroy()
      await wait(first.control.retired, "A releases while its tail is held")
      assert.equal(await Effect.runPromise(Deferred.isDone(first.control.permit)), false)
      assert.deepEqual(exits, [["A", "Interrupted"]])
      assert.deepEqual(released, ["A"])
      assert.deepEqual([...live], ["B"])
      await release(second.control.permit)
      remaining = await bounded(second.done, "B reaches EOF")
      assert.deepEqual(remaining, { status: 200, body: "B:1\nB:2\n", complete: true })
      assert.deepEqual(await bounded(second.control.closed.promise, "B response finished"), {
        headersSent: true, finished: true, status: 200
      })
      await wait(second.control.retired, "B releases at EOF")
    } else {
      await release(first.control.permit)
      await wait(first.control.retired, `${ids[0]} resource release`)
    }

    const partial = await bounded(first.done, `${ids[0]} partial response closed`)
    assert.deepEqual(partial, { status: 200, body: `${ids[0]}:1\n`, complete: false })
    const close = await bounded(first.control.closed.promise, `${ids[0]} server close`)
    assert.deepEqual(close, { headersSent: true, finished: false, status: 200 })
    assert.deepEqual(opened, ids)
    assert.deepEqual(released, ids)
    assert.equal(live.size, 0)
    return { scenario, liveAfterFirst, partial, remaining, close, opened, released, exits, borrowed }
  } finally {
    await Promise.all([...controls.values()].map(control => release(control.permit)))
    for (const client of clients) client.destroy()
    await bounded(new Promise(resolve => {
      server.close(resolve)
      server.closeAllConnections()
    }), "server shutdown")
  }
}
