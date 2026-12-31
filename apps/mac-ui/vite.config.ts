import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sampleArt } from "@squurl/app/sample-art";
import react from "@vitejs/plugin-react";
import { build, type Connect, defineConfig, type Plugin, type UserConfig } from "vite";
import { noticesModules } from "../../scripts/notices-modules-plugin.mjs";
import { FIRST_SCREEN } from "./first-screen.ts";

/** The sample library's pictures, the one copy in git, which the site serves from the same place. */
const SAMPLES = new URL("../site/src/static/samples/", import.meta.url);
const SIZES = ["grid", "full", "play", "lifted"] as const;
const TYPES = { webp: "image/webp", mp4: "video/mp4" } as const;
const PICTURE = /^\/(grid|full|play|lifted)\/([a-z0-9-]+(?:\.\d+)?\.(webp|mp4))(?:\?.*)?$/;

/**
 * The sample library's pictures, its loops in `play` and what is lifted out of some in `lifted`: served at `/samples/<size>/<file>` in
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

/**
 * An icon's shapes without their `key`s. React asks for keys only to warn while developing; these are random
 * letters, which do not compress, and a shape never changes its place in its icon.
 */
function iconsWithoutKeys(): Plugin {
  return {
    name: "squurl-icons-without-keys",
    apply: "build",
    transform: {
      filter: { id: /\/lucide-react\/dist\/esm\/icons\/[\w-]+\.mjs$/ },
      handler: (code) => ({ code: code.replace(/,\s*key: "[^"]*"/g, ""), map: null }),
    },
  };
}

/**
 * Base UI asks a stand-in for the store hook that React has had since 18, and brings another way for
 * React before 19. Neither is ever taken here, so React's own hook stands in their place.
 */
function reactsOwnStore(): Plugin {
  const find = /^use-sync-external-store\/shim(\/with-selector)?$/;
  const replacement = fileURLToPath(new URL("./react-store.ts", import.meta.url));
  return {
    name: "squurl-reacts-own-store",
    apply: "build",
    config: () => ({ resolve: { alias: [{ find, replacement }] } }),
  };
}

/** Notes how much code each module has in the first frame's chunk; `check-bundle.ts` adds what all of it weighs. */
function firstScreenModules(): Plugin {
  return {
    name: "squurl-first-screen-modules",
    generateBundle(_, bundle) {
      if (process.env[FIRST_PASS]) return;
      const entry = Object.values(bundle).find((o) => o.type === "chunk" && o.isEntry);
      if (entry?.type !== "chunk") return;
      const root = fileURLToPath(new URL("../../", import.meta.url));
      const sizes = Object.entries(entry.modules).flatMap(([id, m]) =>
        m.renderedLength > 0
          ? [[id.replace(root, "").replace(/^.*\/node_modules\//, ""), m.renderedLength] as const]
          : [],
      );
      mkdirSync(new URL(".", FIRST_SCREEN), { recursive: true });
      writeFileSync(FIRST_SCREEN, JSON.stringify({ size: 0, modules: Object.fromEntries(sizes) }));
    },
  };
}

/** Set while the first pass below runs, so that pass is a plain build. */
const FIRST_PASS = "SQUURL_FIRST_FRAME_PASS";

function appConfig(): UserConfig {
  return {
    // Relative asset paths so the bundle loads from the app shell's own scheme.
    base: "./",
    plugins: [
      react(),
      iconsWithoutKeys(),
      reactsOwnStore(),
      sampleArt(),
      samplePictures(),
      noticesModules("app"),
      firstScreenModules(),
    ],
    worker: { format: "es", plugins: () => [noticesModules("app")] },
    // check-bundle.ts holds the first chunk to its gzipped budget after the build; this warning is for raw size.
    build: {
      outDir: "dist",
      emptyOutDir: true,
      chunkSizeWarningLimit: 800,
      // The first chunk names no part's own imports: a part asks for them as it arrives, from the
      // app's own files. A style sheet is still waited for.
      modulePreload: { polyfill: false, resolveDependencies: () => [] },
    },
  };
}

/** What an empty library shows (`shell/startPart.ts`): there it is the first screen. */
const START = /\/shell\/startPart\.ts$/;

/**
 * The modules the first frame loads: a first build, not written, gives its entry chunk and every
 * chunk that one imports. Left alone, Rolldown splits what the first frame shares with the parts
 * fetched after it (Settings, the palette: `@squurl/app`'s `lazy.ts`) into common chunks the first
 * frame loads anyway; the real build keeps all of them in the one first chunk, which compresses
 * better and is the one `check-bundle.ts` holds to its budget. The same for what an empty library
 * shows, whose first screen waits for it: one file more, not one for each icon Settings shows too.
 */
async function firstFrame(): Promise<{ first: Set<string>; start: Set<string> }> {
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
    const start = [...chunks.values()].find(
      (c) => c.facadeModuleId && START.test(c.facadeModuleId),
    );
    if (!start) throw new Error("the first pass made no chunk of the empty library's start");
    const loads = (from: string) => {
      const seen = new Set<string>();
      const next = [from];
      for (let name = next.pop(); name !== undefined; name = next.pop()) {
        if (seen.has(name)) continue;
        seen.add(name);
        next.push(...(chunks.get(name)?.imports ?? []));
      }
      return new Set([...seen].flatMap((name) => chunks.get(name)?.moduleIds ?? []));
    };
    return { first: loads(entry.fileName), start: loads(start.fileName) };
  } finally {
    delete process.env[FIRST_PASS];
  }
}

export default defineConfig(async ({ command }) => {
  const config = appConfig();
  if (command !== "build" || process.env[FIRST_PASS]) return config;
  const { first, start } = await firstFrame();
  const group = {
    name: (id: string) => (first.has(id) ? "index" : start.has(id) ? "start" : null),
  };
  return {
    ...config,
    build: { ...config.build, rolldownOptions: { output: { codeSplitting: { groups: [group] } } } },
  };
});
