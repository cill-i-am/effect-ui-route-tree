import test from "node:test"
import {redirectTraces,runRedirectTrace} from "./redirect-refresh-model-case.mts"

for(const trace of redirectTraces)test(`redirect refresh model: ${trace.command} → ${trace.outcome}`,()=>runRedirectTrace(trace))
