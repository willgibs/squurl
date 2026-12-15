import { readdirSync, readFileSync } from "node:fs";
import { sampleArt } from "@squurl/app/sample-art";
import react from "@vitejs/plugin-react";
import { type Connect, defineConfig, type Plugin } from "vite";
import { noticesModules } from "../../scripts/notices-modules-plugin.mjs";

/** The site's museum pictures, the one copy in git; the sample library's list names them. */
const SAMPLES = new URL("../site/src/static/samples/", import.meta.url);
const SIZES = ["grid", "full"] as const;
const PICTURE = /^\/(grid|full)\/([a-z0-9-]+\.webp)(?:\?.*)?$/;

/**
 * The sample library's museum pictures: served at `/samples/<size>/<file>.webp` in development
 * and emitted as `samples/<size>/<file>.webp` in a build, so they reach the app's resources by
 * its copy of `dist` and load from the page's own origin.
 */
function samplePictures(): Plugin {
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    const m = PICTURE.exec(req.url ?? "");
    if (!m) return next();
    try {
      const bytes = readFileSync(new URL(`${m[1]}/${m[2]}`, SAMPLES));
      res.setHeader("Content-Type", "image/webp");
      res.end(bytes);
    } catch {
      next();
    }
  };
  return {
    name: "squurl-sample-pictures",
    configureServer: (server) => void server.middlewares.use("/samples", handler),
    configurePreviewServer: (server) => void server.middlewares.use("/samples", handler),
    generateBundle() {
      for (const size of SIZES) {
        const dir = new URL(`${size}/`, SAMPLES);
        for (const name of readdirSync(dir).filter((n) => n.endsWith(".webp"))) {
          const source = readFileSync(new URL(name, dir));
          this.emitFile({ type: "asset", fileName: `samples/${size}/${name}`, source });
        }
      }
    },
  };
}

export default defineConfig({
  // Relative asset paths so the bundle loads from the app shell's own scheme.
  base: "./",
  plugins: [react(), sampleArt(), samplePictures(), noticesModules("app")],
  worker: { format: "es", plugins: () => [noticesModules("app")] },
  // check-bundle.ts holds the first chunk to its gzipped budget after the build; this warning is for raw size.
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 800 },
});
