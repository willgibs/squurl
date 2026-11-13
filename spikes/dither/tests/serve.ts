// Serves the spike folder: node tests/serve.ts [port]  then open /demo/
import { serve } from "./harness.ts";

const { url } = await serve(Number(process.argv[2] ?? 5178));
console.log(`demo:     ${url}/demo/\ndissolve: ${url}/demo/dissolve.html\nbench:    ${url}/demo/bench.html`);
