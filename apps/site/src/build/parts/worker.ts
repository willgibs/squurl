// Draws the app's parts in a thread of its own, whose globals are a document's (dom.ts), so that
// nothing else in the build takes itself to be in a browser.
import { fileURLToPath } from "node:url";
import { parentPort } from "node:worker_threads";
import react from "@vitejs/plugin-react";
import { runnerImport } from "vite";
import { installDocument } from "./dom.ts";

// Before the app's modules: some of them ask, as they are loaded, whether there is a document.
installDocument();
const { module } = await runnerImport<typeof import("./parts.tsx")>(
  fileURLToPath(new URL("./parts.tsx", import.meta.url)),
  { configFile: false, logLevel: "error", plugins: [react()] },
);
parentPort?.postMessage(await module.renderParts());
process.exit(0);
