// Minimal static server for storybook-static, used by Playwright's webServer.
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../storybook-static", import.meta.url)));
const port = Number(process.env.PORT ?? 6007);
/** Given to every page as `window.__latePictures` (.storybook/preview.tsx), as JSON. */
const late = process.env.LATE_PICTURES;
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
};

/** The first and last byte a request asks for, or null for all of them. A video can only be sought in
 * where these are answered, as the app's own media scheme does. */
function rangeOf(header, size) {
  const asked = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!asked || (!asked[1] && !asked[2])) return null;
  const start = asked[1] ? Number(asked[1]) : Math.max(0, size - Number(asked[2]));
  const end = asked[1] && asked[2] ? Math.min(size - 1, Number(asked[2])) : size - 1;
  return start <= end ? { start, end } : null;
}

createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  let file = normalize(join(root, pathname));
  if (!file.startsWith(root)) {
    res.writeHead(403).end();
    return;
  }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file)) {
    res.writeHead(404).end("not found");
    return;
  }
  if (late && file.endsWith("iframe.html")) {
    const page = readFileSync(file, "utf8");
    res.writeHead(200, { "content-type": types[".html"] });
    res.end(page.replace("<head>", `<head><script>window.__latePictures = ${late};</script>`));
    return;
  }
  const { size } = statSync(file);
  const headers = {
    "content-type": types[extname(file)] ?? "application/octet-stream",
    "accept-ranges": "bytes",
  };
  const range = rangeOf(req.headers.range, size);
  if (range) {
    const { start, end } = range;
    headers["content-range"] = `bytes ${start}-${end}/${size}`;
    headers["content-length"] = end - start + 1;
    res.writeHead(206, headers);
    createReadStream(file, range).pipe(res);
    return;
  }
  res.writeHead(200, { ...headers, "content-length": size });
  createReadStream(file).pipe(res);
}).listen(port, "127.0.0.1", () => console.log(`workbench: http://127.0.0.1:${port}`));
