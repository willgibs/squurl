// The pages the wall is tried on, and the server they come from: our own pictures and drawings only.
import { existsSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SAMPLES = fileURLToPath(new URL("../../site/src/static/samples/", import.meta.url));

/** A drawing of any size that can be told from the next: a ground, a sun and two hills. */
function drawing(name: string, w: number, h: number): string {
  let seed = 7;
  for (const c of name) seed = (seed * 31 + c.charCodeAt(0)) % 997;
  const tone = (turn: number, light: number) => `hsl(${(seed * 47 + turn) % 360} 42% ${light}%)`;
  const open = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`;
  if (name.startsWith("clear")) {
    const ink = name.includes("white") ? "#ffffff" : "#000000";
    return `${open}<g fill="${ink}"><circle cx="${w * 0.3}" cy="${h / 2}" r="${h * 0.3}"/><rect x="${w * 0.52}" y="${h * 0.3}" width="${w * 0.34}" height="${h * 0.4}"/></g></svg>`;
  }
  const r = Math.min(w, h) * 0.18;
  return `${open}<rect width="${w}" height="${h}" fill="${tone(0, 78)}"/><circle cx="${w * 0.7}" cy="${h * 0.32}" r="${r}" fill="${tone(40, 58)}"/><path d="M0 ${h * 0.7}Q${w * 0.3} ${h * 0.4} ${w * 0.6} ${h * 0.75}T${w} ${h * 0.6}V${h}H0z" fill="${tone(150, 42)}"/><path d="M0 ${h * 0.86}Q${w * 0.4} ${h * 0.66} ${w} ${h * 0.9}V${h}H0z" fill="${tone(190, 28)}"/></svg>`;
}

const doc = (title: string, body: string) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title><style>body{margin:0;font:16px sans-serif}img,video{display:block}</style><body>${body}</body></html>`;

const img = (src: string, size: string, more = "") => `<img src="${src}" ${size} ${more}>`;

/** Everything a page does with a picture, on one page. */
const everything = doc(
  "Harbor posters",
  `
  <img src="/art/hero-800x500.png" srcset="/art/hero-800x500.png 800w, /art/hero-1600x1000.png 1600w, /art/hero-2400x1500.png 2400w" sizes="800px" width="800" height="500" alt="Harbor at dusk">
  <div style="position:relative;width:600px;height:400px">${img("/art/covered-1200x800.png", 'width="600" height="400"', 'alt="Under a cover"')}<a href="#" style="position:absolute;inset:0"></a></div>
  <picture><source type="image/webp" srcset="/art/pick-900x900.webp 900w, /art/pick-1800x1800.webp 1800w"><img src="/art/pick-300x300.png" width="300" height="300" alt="Picked"></picture>
  <div style="width:700px;height:300px;background:url('/art/ground-1400x600.png') center/cover" aria-label="A ground"></div>
  <div style="width:700px;height:300px;background-image:image-set(url('/art/set-700x300.png') 1x, url('/art/set-1400x600.png') 2x);background-size:cover"></div>
  <style>.b{width:500px;height:200px;position:relative}.b::before{content:"";position:absolute;inset:0;background:url("/art/before-1000x400.png") 0/100% no-repeat}.t{width:500px;height:200px;background:url("/art/texture-8x8.png")}</style>
  <div class="b"></div><div class="t"></div>
  ${["one", "two"].map((n) => `<img src="/art/blank-1x1.gif" data-src="/art/wait-${n}-1000x700.png" width="400" height="280" alt="Waiting ${n}">`).join("")}
  <div style="display:flex;gap:8px">${img("/art/hero-240x150.png", 'width="240" height="150"')}${img("/art/pick-150x150.png", 'width="150"')}
  ${img("/art/logo-512x512.png", 'width="24" height="24"')}${img("/art/small-64x64.png", "")}${img("/art/pixel-1x1.gif", "")}${img("/missing.png", 'width="300" height="200"')}</div>
  <video src="/samples/play/loop-02.mp4" poster="/art/loop-960x540.png" width="480" height="270" muted loop aria-label="A loop"></video>
  <video id="stream" poster="/art/film-1280x720.png" width="480" height="270"></video>
  <x-card id="host"></x-card>
  <iframe src="/within" width="500" height="300"></iframe>
  ${img("javascript:alert(1)", 'width="300" height="300"')}
  <img src="/art/last-1100x1100.png" width="300" height="300" alt="&lt;img src=x onerror=alert(1)&gt; &#x202E;desrever">
  <div style="height:9000px"></div>
  <img src="/art/far-1300x900.png" loading="lazy" width="650" height="450" alt="Far below">
  <script>
    document.getElementById("stream").src = URL.createObjectURL(new MediaSource());
    document.getElementById("host").attachShadow({ mode: "closed" }).innerHTML = '<img src="/art/shadow-900x600.png" width="450" height="300" alt="In a closed root">';
  </script>`,
);

/** The addresses of `everything` that are to come out of it, each at its largest. */
export const ALL_OF_IT = [
  "/art/hero-2400x1500.png",
  "/art/pick-1800x1800.webp",
  "/art/last-1100x1100.png",
  "/art/far-1300x900.png",
  "/art/covered-1200x800.png",
  "/art/shadow-900x600.png",
  "/art/within-800x600.png",
  "/samples/play/loop-02.mp4",
  "/art/set-1400x600.png",
  "/art/ground-1400x600.png",
  "/art/before-1000x400.png",
  "/art/film-1280x720.png",
  "/art/wait-one-1000x700.png",
  "/art/wait-two-1000x700.png",
];

const many = (count: number) =>
  Array.from({ length: count }, (_, i) => {
    const [w, h] = [
      [800, 600],
      [600, 800],
      [900, 900],
      [1200, 675],
      [640, 960],
    ][i % 5] as [number, number];
    return img(`/art/n${i}-${w + (i % 7) * 10}x${h}.png`, 'width="200"');
  }).join("");

/** A list that puts its pictures in only as they come near, and takes them out again behind. */
const scrolling = doc(
  "A long list",
  `<div id="list"></div><script>
  const list = document.getElementById("list");
  for (let i = 0; i < 40; i++) { const d = document.createElement("div"); d.style.height = "420px"; d.dataset.i = i; list.append(d); }
  const o = new IntersectionObserver((all) => { for (const { isIntersecting, target } of all) target.innerHTML = isIntersecting ? '<img src="/art/s' + target.dataset.i + '-900x600.png" width="600" height="400">' : ""; });
  for (const d of list.children) o.observe(d);
  </script>`,
);

export /** Pictures of several makers, each named in another way, and some whose maker nobody names. */
const makers = doc(
  "Plates",
  `<meta name="author" content="The Journal">
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[
    {"@type":"Article","author":{"@type":"Person","name":"A Writer"},"image":"/art/plain-900x600.png"},
    {"@type":"ImageObject","contentUrl":"/art/stated-1200x800.png","creator":{"@id":"#lena"},"copyrightHolder":"An Agency"},
    {"@type":"Person","@id":"#lena","name":"Lena\\u202e Orsund"},
    {"@type":"VisualArtwork","creator":["Mira Holt",{"name":"Studio Quarterdeck"}],"image":"/art/work-1000x1000.png"}]}</script>
  <script type="application/ld+json">{ not json</script>
  ${img("/art/stated-600x400.png", 'width="600" height="400"', 'alt="Stated"')}
  ${img("/art/work-1000x1000.png", 'width="400" height="400"', 'alt="Work"')}
  <article itemscope itemtype="https://schema.org/Article"><span itemprop="creator">A Writer</span>
    <figure>${img("/art/figure-1100x700.png", 'width="550" height="350"', 'alt="Figure"')}
      <figcaption>Photograph: <a itemprop="creator" href="/people/ada">Ada <b>Lind</b></a>, from An Archive</figcaption></figure>
    ${img("/art/plain-900x600.png", 'width="450" height="300"', 'alt="Plain"')}
    <figure>${img("/art/other-800x500.png", 'width="400" height="250"', 'alt="Other"')}
      <div itemscope itemtype="https://schema.org/Book"><span itemprop="creator">A Bookbinder</span></div></figure>
  </article>
  <div itemscope itemtype="https://schema.org/ImageObject">${img("/art/marked-700x700.png", 'width="350" height="350" itemprop="contentUrl"', 'alt="Marked"')}
    <span itemprop="creator" itemscope itemtype="https://schema.org/Person"><meta itemprop="name" content="&lt;b&gt;Noor&lt;/b&gt; Vale"></span></div>`,
);

/** A page of many pictures and much text, all of it about itself, to see that a save does not wait. */
const wordy = doc(
  "Wordy",
  `${Array.from({ length: 3000 }, (_, i) => `<figure><a itemprop="creator">Maker ${i}</a></figure>`).join("")}
  <script type="application/ld+json">${JSON.stringify({ "@graph": Array.from({ length: 20_000 }, (_, i) => ({ "@type": "ImageObject", contentUrl: `/art/n${i}-900x600.png`, creator: `Maker ${i}` })) })}</script>
  ${img("/art/n7-900x600.png", 'width="450" height="300"')}`,
);

const PAGES: Record<string, string> = {
  "/makers": makers,
  "/wordy": wordy,
  "/everything": everything,
  "/within": doc("Within", img("/art/within-800x600.png", 'width="400" height="300"')),
  "/none": doc("Words only", "<p>Nothing to see here.</p>"),
  "/one": doc("One", img("/art/one-1600x1000.png", 'width="800"', 'alt="The one"')),
  "/many": doc("Four hundred", many(400)),
  "/scrolling": scrolling,
  "/guarded": doc(
    "Guarded",
    `<script>const other = location.origin.replace("127.0.0.1", "localhost");</script>${img("/refused/a-900x600.png", 'width="450"', 'alt="Asks where it is shown"')}${img("/own/b-900x600.png", 'width="450"', 'alt="For this site alone"')}<script>
    document.write('<img width="450" crossorigin="anonymous" alt="Shared by the rules" src="' + other + '/shared/c-900x600.png">');
    </script>`,
  ),
};

export interface Seen {
  path: string;
  cookie: string | undefined;
  referer: string | undefined;
  mode: string;
}

export class Pages {
  readonly seen: Seen[] = [];
  private constructor(
    private readonly server: Server,
    readonly origin: string,
  ) {}

  static async start(): Promise<Pages> {
    let pages: Pages | undefined;
    const server = createServer((request, response) => pages?.answer(request, response));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    pages = new Pages(server, `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    return pages;
  }

  close = () => this.server.close();

  private answer(request: IncomingMessage, response: ServerResponse): void {
    const path = new URL(request.url ?? "/", this.origin).pathname;
    const { cookie, referer } = request.headers;
    this.seen.push({ path, cookie, referer, mode: String(request.headers["sec-fetch-mode"]) });
    const page = PAGES[path];
    // What the browser holds for this site is set by its pages. The panel's own requests, which say of
    // no page that they come from it, are given another, so that each can be told where it turns up.
    const any = "Path=/; SameSite=None; Secure";
    if (page !== undefined) {
      response.setHeader("set-cookie", ["person=1; Path=/", `person-any=1; ${any}`]);
    } else if (referer === undefined) response.setHeader("set-cookie", `panel=1; ${any}`);
    if (page !== undefined) {
      response.setHeader("content-type", "text/html");
      response.end(page);
      return;
    }
    const art = /^\/(art|refused|own|shared)\/([\w-]+)-(\d+)x(\d+)\.\w+$/.exec(path);
    if (art !== null) {
      const [, kind, name, w, h] = art;
      if (kind === "refused" && referer === undefined) {
        response.statusCode = 403;
        response.end();
        return;
      }
      if (kind === "own" || kind === "shared") {
        response.setHeader("cross-origin-resource-policy", "same-origin");
      }
      if (kind === "shared") response.setHeader("access-control-allow-origin", "*");
      response.setHeader("content-type", "image/svg+xml");
      response.end(drawing(name ?? "", Number(w), Number(h)));
      return;
    }
    const file = path.startsWith("/samples/") ? join(SAMPLES, path.slice(9)) : "";
    if (file === "" || !existsSync(file)) {
      response.statusCode = 404;
      response.end();
      return;
    }
    response.setHeader("content-type", file.endsWith(".mp4") ? "video/mp4" : "image/webp");
    response.end(readFileSync(file));
  }
}
