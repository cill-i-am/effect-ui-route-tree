import assert from "node:assert/strict"

// The linked checkout has its own dev dependencies. Use the fixture's single
// peer installation even for imports from inside the linked package.
export function consumerPeers(resolveDir) {
  return { name: "consumer-peers", setup(builder) {
    builder.onResolve({ filter: /^(effect|@effect\/ui)(\/|$)/ }, args => {
      if (args.pluginData?.consumerPeer) return
      return builder.resolve(args.path, { kind: args.kind, resolveDir, pluginData: { consumerPeer: true } })
    })
    builder.onEnd(({ errors, metafile }) => {
      if (errors.length) return
      const paths = Object.keys(metafile.inputs)
      assert.ok(paths.includes("node_modules/effect-ui-route-tree/dist/effect-ui.js"))
      for (const name of ["effect", "@effect/ui"]) {
        const inputs = paths.filter(path => path.includes(`node_modules/${name}/`))
        assert.ok(inputs.length > 0 && inputs.every(path => path.startsWith(`node_modules/${name}/`)), `Unexpected second instance of ${name}`)
      }
    })
  } }
}

export async function withFixture(server, browser, options, visit) {
  await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject)
      resolve()
    })
  })
  try {
    const context = await browser.newContext(options)
    try {
      return await visit(await context.newPage(), `http://127.0.0.1:${server.address().port}`)
    } finally { await context.close() }
  } finally {
    await new Promise(resolve => {
      server.close(resolve)
      server.closeAllConnections()
    })
  }
}
