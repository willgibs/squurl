// Renders each content page's React tree to static HTML, in development and in the build.
//
// Every content page is a tiny HTML file in src/ (head boilerplate, the stylesheets, the scripts)
// holding two markers. This plugin replaces them with the page's head tags and body from
// src/content/pages.tsx, before Vite processes the HTML, so the first response is the whole page.
//
// Three pages show parts of the app itself, or what is in its sample library. The app's own components draw those while the site is
// built (parts/), and src/client/parts.css keeps the app's rules for them (page-styles.ts).
import { existsSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { type Plugin, runnerImport } from "vite";
import { keepUsed, styleClasses } from "./page-styles.ts";
import { type Parts, readParts } from "./parts/index.ts";
import { releaseFiles } from "./release-files.ts";

/** Content pages, by file name in src/ (and in dist/). `/privacy` serves `privacy.html`. */
export const PAGES = [
  "index",
  "privacy",
  "work",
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

/** The pages that show parts of the app, and so link src/client/parts.css. */
const WITH_PARTS: readonly PageKey[] = ["index", "agents", "work"];

interface Rendered {
  head: string;
  body: string;
}
interface PagesModule {
  renderPage(key: PageKey, parts: Parts | null): Rendered;
}

const entry = fileURLToPath(new URL("../content/pages.tsx", import.meta.url));
const web = fileURLToPath(new URL("../", import.meta.url));
const partsCss = fileURLToPath(new URL("../client/parts.css", import.meta.url));

const isPage = (key: string): key is PageKey => (PAGES as readonly string[]).includes(key);

export function prerender(): Plugin {
  let pages: Promise<PagesModule> | null = null;
  let load = () =>
    runnerImport<PagesModule>(entry, {
      configFile: false,
      logLevel: "error",
      plugins: [react()],
    }).then((r) => r.module);
  /** The pages with parts, without style attributes, and the rules those became. */
  let drawn: Promise<{ pages: Map<PageKey, Rendered>; css: string }> | null = null;
  const draw = async () => {
    const [{ renderPage }, parts] = await Promise.all([module(), readParts()]);
    const rendered = WITH_PARTS.map((key) => ({ key, ...renderPage(key, parts) }));
    // One set of classes for all of them: they share the stylesheet.
    const mark = "<!--page-->";
    const { html, css } = styleClasses(rendered.map((p) => p.body).join(mark));
    const bodies = html.split(mark);
    return {
      pages: new Map(
        rendered.map(({ key, head }, i) => [key, { head, body: bodies[i] as string }] as const),
      ),
      css,
    };
  };
  const module = () => {
    pages ??= load();
    return pages;
  };
  const withParts = () => {
    // What failed is tried again: in development the next request may find it mended.
    drawn ??= draw().catch((error) => {
      drawn = null;
      throw error;
    });
    return drawn;
  };
  return {
    name: "squurl-site-prerender",
    // The update feed and the install script, when a release has written them (release-files.ts).
    generateBundle() {
      for (const file of releaseFiles()) this.emitFile({ type: "asset", ...file });
    },
    // After Vite has put the app's stylesheets together, before it writes or serves them.
    async transform(css, id) {
      if ((id.split("?")[0] ?? "") !== partsCss) return null;
      const all = await withParts();
      const html = [...all.pages.values()].map((p) => p.body).join("");
      // The app's rules in a layer of their own (base.css): the page's give its parts their place.
      return { code: `@layer app{${keepUsed(css, html)}}\n${all.css}`, map: null };
    },
    configureServer(server) {
      load = () => server.ssrLoadModule(entry) as Promise<PagesModule>;
      // Whatever is edited, the next request sees the pages drawn anew.
      server.watcher.on("change", () => {
        pages = null;
        drawn = null;
      });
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
        const page = WITH_PARTS.includes(key)
          ? (await withParts()).pages.get(key)
          : (await module()).renderPage(key, null);
        if (!page) throw new Error(`prerender: ${key}.html was not drawn`);
        return html.replace(HEAD_MARK, () => page.head).replace(BODY_MARK, () => page.body);
      },
    },
  };
}
