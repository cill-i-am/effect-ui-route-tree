using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name = "worker", worker = (
    compatibilityDate = "2026-11-17",
    modules = [(name = "server/index.js", esModule = embed "dist/server/index.js")]
  ))],
  sockets = [(name = "preview", address = "127.0.0.1:48982", http = (), service = (name = "worker"))]
);
