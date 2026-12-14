// Renders each content page's React tree to static HTML, in development and in the build.
//
// Every content page is a tiny HTML file in src/ (head boilerplate, the stylesheet, the shell
// script) holding two markers. This plugin replaces them with the page's head tags and body from
// src/content/pages.tsx, before Vite processes the HTML, so the first response is the whole page.
import { existsSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { type Plugin, runnerImport } from "vite";
import { releaseFiles } from "./release-files.ts";

/** Content pages, by file name in src/ (and in dist/). `/privacy` serves `privacy.html`. */
export const PAGES = [
  "index",
  "privacy",
  "agents",
  "iphone",
  "guides",
  "download",
  "changes",
  "404",
] as const;
export type PageKey = (typeof PAGES)[number];

export const HEAD_MARK = "<!--page:head-->";
export const BODY_MARK = "<!--page:body-->";

interface PagesModule {
  renderPage(key: PageKey): { head: string; body: string; htmlAttrs: string; colorScheme: string };
}

const ROOT_TAG = '<html lang="en">';
const SCHEME_META = '<meta name="color-scheme" content="light dark" />';

const entry = fileURLToPath(new URL("../content/pages.tsx", import.meta.url));
const web = fileURLToPath(new URL("../", import.meta.url));

const isPage = (key: string): key is PageKey => (PAGES as readonly string[]).includes(key);

export function prerender(): Plugin {
  let built: Promise<PagesModule> | null = null;
  return {
    name: "squurl-site-prerender",
    // The update feed and the install script, when a release has written them (release-files.ts).
    generateBundle() {
      for (const file of releaseFiles()) this.emitFile({ type: "asset", ...file });
    },
    configureServer(server) {
      // Development only: `/privacy` serves src/privacy.html, as Cloudflare's default
      // html_handling does for dist/privacy.html.
      server.middlewares.use((req, _res, next) => {
        const path = (req.url ?? "/").split("?")[0] ?? "/";
        const name = path.slice(1);
        if (/^[a-z0-9-]+$/.test(name) && existsSync(`${web}${name}.html`)) {
          req.url = `/${name}.html${(req.url ?? "").slice(path.length)}`;
        }
        next();
      });
    },
    transformIndexHtml: {
      order: "pre",
      async handler(html, ctx) {
        if (!html.includes(BODY_MARK)) return html;
        const key = basename(ctx.filename, ".html");
        if (!isPage(key)) throw new Error(`prerender: ${key}.html is not listed in PAGES`);
        let mod: PagesModule;
        if (ctx.server) {
          mod = (await ctx.server.ssrLoadModule(entry)) as PagesModule;
        } else {
          built ??= runnerImport<PagesModule>(entry, {
            configFile: false,
            logLevel: "error",
            plugins: [react()],
          }).then((r) => r.module);
          mod = await built;
        }
        const { head, body, htmlAttrs, colorScheme } = mod.renderPage(key);
        if (!html.includes(ROOT_TAG) || !html.includes(SCHEME_META)) {
          throw new Error(`prerender: ${key}.html must hold ${ROOT_TAG} and ${SCHEME_META}`);
        }
        return html
          .replace(ROOT_TAG, `<html lang="en"${htmlAttrs}>`)
          .replace(SCHEME_META, `<meta name="color-scheme" content="${colorScheme}" />`)
          .replace(HEAD_MARK, head)
          .replace(BODY_MARK, body);
      },
    },
  };
}
