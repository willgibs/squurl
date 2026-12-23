import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sampleArt } from "@squurl/app/sample-art";
import react from "@vitejs/plugin-react";
import { build, type Connect, defineConfig, type Plugin, type UserConfig } from "vite";
import { noticesModules } from "../../scripts/notices-modules-plugin.mjs";

/** The sample library's pictures, the one copy in git, which the site serves from the same place. */
const SAMPLES = new URL("../site/src/static/samples/", import.meta.url);
const SIZES = ["grid", "full", "play"] as const;
const TYPES = { webp: "image/webp", mp4: "video/mp4" } as const;
const PICTURE = /^\/(grid|full|play)\/([a-z0-9-]+\.(webp|mp4))(?:\?.*)?$/;

/**
 * The sample library's pictures, and its loops in `play`: served at `/samples/<size>/<file>` in
 * development and emitted as `samples/<size>/<file>` in a build, so they reach the app's resources by
 * its copy of `dist` and load from the page's own origin.
 */
function samplePictures(): Plugin {
  const handler: Connect.NextHandleFunction = (req, res, next) => {
    const m = PICTURE.exec(req.url ?? "");
    if (!m) return next();
    try {
      const bytes = readFileSync(new URL(`${m[1]}/${m[2]}`, SAMPLES));
      res.setHeader("Content-Type", TYPES[m[3] as keyof typeof TYPES]);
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
        for (const name of readdirSync(dir).filter((n) => /\.(webp|mp4)$/.test(n))) {
          const source = readFileSync(new URL(name, dir));
          this.emitFile({ type: "asset", fileName: `samples/${size}/${name}`, source });
        }
      }
    },
  };
}

/** Set while the first pass below runs, so that pass is a plain build. */
const FIRST_PASS = "SQUURL_FIRST_FRAME_PASS";

function appConfig(): UserConfig {
  return {
    // Relative asset paths so the bundle loads from the app shell's own scheme.
    base: "./",
    plugins: [react(), sampleArt(), samplePictures(), noticesModules("app")],
    worker: { format: "es", plugins: () => [noticesModules("app")] },
    // check-bundle.ts holds the first chunk to its gzipped budget after the build; this warning is for raw size.
    build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 800 },
  };
}

/**
 * The modules the first frame loads: a first build, not written, gives its entry chunk and every
 * chunk that one imports. Left alone, Rolldown splits what the first frame shares with the parts
 * fetched after it (Settings, the palette: `@squurl/app`'s `lazy.ts`) into common chunks the first
 * frame loads anyway; the real build keeps all of them in the one first chunk, which compresses
 * better and is the one `check-bundle.ts` holds to its budget.
 */
async function firstFrame(): Promise<Set<string>> {
  process.env[FIRST_PASS] = "1";
  try {
    const config = appConfig();
    const result = await build({
      ...config,
      configFile: false,
      root: fileURLToPath(new URL(".", import.meta.url)),
      logLevel: "warn",
      build: { ...config.build, write: false, emptyOutDir: false },
    });
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) =>
      "output" in r ? r.output : [],
    );
    const chunks = new Map(
      outputs.flatMap((o) => (o.type === "chunk" ? [[o.fileName, o] as const] : [])),
    );
    const entry = [...chunks.values()].find((c) => c.isEntry);
    if (!entry) throw new Error("the first pass made no entry chunk");
    const seen = new Set<string>();
    const next = [entry.fileName];
    for (let name = next.pop(); name !== undefined; name = next.pop()) {
      if (seen.has(name)) continue;
      seen.add(name);
      next.push(...(chunks.get(name)?.imports ?? []));
    }
    return new Set([...seen].flatMap((name) => chunks.get(name)?.moduleIds ?? []));
  } finally {
    delete process.env[FIRST_PASS];
  }
}

export default defineConfig(async ({ command }) => {
  const config = appConfig();
  if (command !== "build" || process.env[FIRST_PASS]) return config;
  const first = await firstFrame();
  const group = { name: (id: string) => (first.has(id) ? "index" : null) };
  return {
    ...config,
    build: { ...config.build, rolldownOptions: { output: { codeSplitting: { groups: [group] } } } },
  };
});
