// A local static server for the built site that behaves like Cloudflare Workers static assets
// with the default `html_handling: "auto-trailing-slash"` and `not_found_handling: "404-page"`:
// `/privacy` serves privacy.html, `/privacy.html` and `/privacy/` redirect (307) to `/privacy`,
// unknown paths get 404.html with status 404, and `_headers` is applied but never served.
// For tests and local preview only; Cloudflare itself is the reference.
//
//   node scripts/serve.ts dist [--port 4321]
//
// Under scripts/e2e.sh it also records its pid and stops when that script has gone (underTests).
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { headersFor, parseHeaders } from "../src/build/headers.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".mp4": "video/mp4",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
};

/** Files Cloudflare reads as configuration and never serves. */
const HIDDEN = new Set(["/_headers", "/_redirects"]);

export function startServer(dir: string, port: number): Promise<Server> {
  const root = resolve(dir);
  const headersFile = join(root, "_headers");
  const rules = existsSync(headersFile) ? parseHeaders(readFileSync(headersFile, "utf8")) : [];

  const isFile = (rel: string): boolean => {
    const full = join(root, rel);
    return full.startsWith(root) && existsSync(full) && statSync(full).isFile();
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    let path: string;
    try {
      path = normalize(decodeURIComponent(url.pathname));
    } catch {
      res.writeHead(400).end();
      return;
    }
    const redirect = (to: string) => {
      res.writeHead(307, { Location: `${to}${url.search}` }).end();
    };

    // html_handling: auto-trailing-slash, for a site of flat `<name>.html` files.
    if (path === "/index.html") return redirect("/");
    if (path.endsWith(".html") && isFile(path)) return redirect(path.slice(0, -5));
    if (path.length > 1 && path.endsWith("/") && isFile(`${path.slice(0, -1)}.html`)) {
      return redirect(path.slice(0, -1));
    }

    let file: string | null = null;
    let status = 200;
    if (path === "/") file = "/index.html";
    else if (!HIDDEN.has(path) && !path.endsWith(".html") && isFile(`${path}.html`)) {
      file = `${path}.html`;
    } else if (!HIDDEN.has(path) && isFile(path)) file = path;
    if (!file) {
      status = 404;
      file = isFile("/404.html") ? "/404.html" : null;
    }

    const headers: Record<string, string> = {};
    for (const [name, value] of headersFor(rules, url.pathname)) headers[name] = value;
    if (!file) {
      res.writeHead(status, headers).end("Not found");
      return;
    }
    // A Content-Type from _headers wins, as it does for /install.sh.
    headers["content-type"] ??= TYPES[extname(file)] ?? "application/octet-stream";
    let body = readFileSync(join(root, file));
    // A video is asked for in parts, one range at a time.
    const part = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
    if (part && status === 200 && Number(part[1]) < body.length) {
      const from = Number(part[1]);
      const to = Math.min(part[2] ? Number(part[2]) : body.length, body.length - 1);
      headers["content-range"] = `bytes ${from}-${to}/${body.length}`;
      body = body.subarray(from, to + 1);
      status = 206;
    }
    headers["content-length"] = String(body.length);
    res.writeHead(status, headers);
    res.end(req.method === "HEAD" ? undefined : body);
  });
  return new Promise((done) => server.listen(port, "127.0.0.1", () => done(server)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2] ?? "dist";
  const at = process.argv.indexOf("--port");
  const port = at > 0 ? Number(process.argv[at + 1]) : Number(process.env.SITE_PORT ?? 4321);
  if (!existsSync(join(dir, "index.html"))) {
    console.error(`serve: ${dir}/index.html is missing; run the site build first`);
    process.exit(1);
  }
  underTests(port);
  void startServer(dir, port).then(() => console.log(`site: http://127.0.0.1:${port}/`));
}

/**
 * Under scripts/e2e.sh (the site's tests), which sets both variables: leave this server's pid where that
 * script finds it, and stop once that script has gone, so no way a run ends leaves the port held.
 */
function underTests(port: number): void {
  const pids = process.env.SQUURL_SITE_PIDS;
  const owner = Number(process.env.SQUURL_SITE_OWNER);
  if (!pids || !(owner > 0)) return;
  const file = join(pids, `${port}.pid`);
  const check = () => {
    try {
      process.kill(owner, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM") return;
      rmSync(file, { force: true });
      process.exit(0);
    }
  };
  check();
  writeFileSync(file, `${process.pid} ${owner}\n`);
  setInterval(check, 1000).unref();
}
