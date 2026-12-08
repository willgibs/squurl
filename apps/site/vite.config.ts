// squurl.com, built to static files in dist/ (docs/adr/0010-site-vite-prerender.md).
//
// Every page's content is rendered to HTML at build time (src/build/prerender.ts), so it reads
// with JavaScript off. The only script on a content page is the small shell (src/client/shell.ts);
// the live demo is a second page (src/demo.html) that the shell frames once the hero is in view.
//
// wrangler.jsonc deploys dist/.
import { fileURLToPath } from "node:url";
import { sampleArt } from "@squurl/app/sample-art";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { noticesModules } from "../../scripts/notices-modules-plugin.mjs";
import { PAGES, prerender } from "./src/build/prerender.ts";

const src = fileURLToPath(new URL("./src/", import.meta.url));

export default defineConfig({
  root: src,
  // Copied as they are (_headers and the hero stills).
  publicDir: `${src}static`,
  base: "/",
  plugins: [react(), sampleArt(), prerender(), noticesModules("site")],
  worker: { format: "es", plugins: () => [noticesModules("site")] },
  build: {
    outDir: fileURLToPath(new URL("./dist/", import.meta.url)),
    emptyOutDir: true,
    // No data: URLs: the pages' CSP allows images only from 'self'.
    assetsInlineLimit: 0,
    // The shell is a module script; every browser the site supports has modulepreload.
    modulePreload: { polyfill: false },
    // The demo bundle is the app (about 190 KB gzipped); the warning is for raw size.
    chunkSizeWarningLimit: 900,
    rolldownOptions: {
      input: Object.fromEntries([...PAGES, "demo"].map((p) => [p, `${src}${p}.html`])),
    },
  },
});
