import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { demoImages } from "../sample/images.ts";
import { demoPort } from "./port.ts";

// Cross-origin isolation un-clamps performance.now() in WebKit (1 ms otherwise).
const isolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react(), demoImages()],
  server: { port: demoPort(), strictPort: true, headers: isolation },
  preview: { port: demoPort(), strictPort: true, headers: isolation },
});
