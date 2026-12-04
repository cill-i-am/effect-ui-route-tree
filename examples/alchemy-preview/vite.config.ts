import { defineConfig } from "vite"
import { plugin } from "effect/ui/html/HtmlServerVite"

export default defineConfig({
  build: {outDir:"dist/client"},
  plugins: [plugin({entry:"/entry.server.ts",serverOutDir:"dist/server"})]
})
