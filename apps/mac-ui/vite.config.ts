import { sampleArt } from "@squurl/app/sample-art";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { noticesModules } from "../../scripts/notices-modules-plugin.mjs";

export default defineConfig({
  // Relative asset paths so the bundle loads from the app shell's own scheme.
  base: "./",
  plugins: [react(), sampleArt(), noticesModules("app")],
  worker: { format: "es", plugins: () => [noticesModules("app")] },
  // The main bundle is about 190 KB gzipped (budget 300 KB); the warning is for raw size.
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 800 },
});
