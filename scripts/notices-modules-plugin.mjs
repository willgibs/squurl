// A Vite plugin that writes the modules a build put into its bundles, for `just notices`.
// It does nothing unless SQUURL_NOTICES_OUT names a folder, so no ordinary build changes.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function noticesModules(bundle) {
  return {
    name: "squurl-notices-modules",
    apply: "build",
    generateBundle(_options, output) {
      const dir = process.env.SQUURL_NOTICES_OUT;
      if (!dir) return;
      const file = join(dir, `${bundle}.json`);
      let ids = [];
      try {
        ids = JSON.parse(readFileSync(file, "utf8"));
      } catch {}
      const set = new Set(ids);
      for (const chunk of Object.values(output)) {
        if (chunk.type !== "chunk") continue;
        for (const id of chunk.moduleIds ?? Object.keys(chunk.modules ?? {})) {
          if (id.includes("/node_modules/")) set.add(id.split("?")[0]);
        }
      }
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, JSON.stringify([...set].sort()));
    },
  };
}
