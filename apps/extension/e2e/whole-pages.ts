// The pages Capture Whole Page is tried on, made for it (e2e/whole-page.e2e.ts).

const colors = (n: number, height: number, words = "Section") =>
  Array.from(
    { length: n },
    (_, i) =>
      `<section style="height:${height}px;background:hsl(${(i * 47) % 360} 60% 85%)"><h2>${words} ${i + 1}</h2><p>Twelve point type, set small, to see what becomes of its edges: Hamburgefonstiv 0123456789.</p></section>`,
  ).join("");

const STYLE = `*{box-sizing:border-box}body{margin:0;font:12px/18px system-ui}h2{margin:0;font-size:22px;line-height:40px}
section{padding:20px;border-bottom:1px solid #888}header{height:60px;padding:20px;background:#14233a;color:#fff}`;

const page = (title: string, style: string, body: string, attributes = "") =>
  `<!doctype html><html ${attributes}><meta charset="utf-8"><title>${title}</title><style>${STYLE}${style}</style><body>${body}</body></html>`;

/** Counts every change a script of the page could see. */
const WATCH = `<script>window.changes=0;new MutationObserver((all)=>{window.changes+=all.length}).observe(document,{subtree:true,childList:true,attributes:true,characterData:true})</script>`;

/** A drawn picture that comes a quarter of a second late (`/<n>.svg`). */
const drawing = (n: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="420"><rect width="900" height="420" fill="hsl(${(n * 67) % 360} 45% 40%)"/><circle cx="${150 + n * 60}" cy="210" r="120" fill="hsl(${(n * 67 + 180) % 360} 70% 70%)"/></svg>`;

/** Every pixel its own color, as in a photograph: heavy as a PNG. */
const noise = (rows: number) =>
  `<canvas id="noise" width="1000" height="${rows}" style="display:block;width:100%;height:${rows}px"></canvas><script>{const g=document.getElementById("noise").getContext("2d"),d=g.createImageData(1000,${rows});let s=7;for(let i=0;i<d.data.length;i++)d.data[i]=i%4===3?255:(s=(s*16807)%2147483647)&255;g.putImageData(d,0,0)}</script>`;

const FEED = (more: boolean) =>
  page(
    "Feed",
    "",
    more
      ? `<main>${colors(4, 300, "Post")}</main><script>let n=4;const add=()=>{for(let k=0;k<4;k++,n++){const s=document.createElement("section");s.style.cssText="height:300px;background:hsl("+(n*47)%360+" 60% 85%)";s.innerHTML="<h2>Post "+(n+1)+"</h2><p>Twelve point type, set small, to see what becomes of its edges: Hamburgefonstiv 0123456789.</p>";document.querySelector("main").append(s)}};let on=false;addEventListener("scroll",()=>{if(!on&&scrollY+innerHeight>document.documentElement.scrollHeight-200){on=true;setTimeout(()=>{add();on=false},300)}})</script>`
      : `<main>${colors(60, 300, "Post")}</main>`,
  );

export const PAGES: Record<string, string> = {
  sticky: page(
    "Sticky",
    "html{scroll-behavior:smooth}header{position:sticky;top:0;z-index:9}.chat{position:fixed;right:20px;bottom:20px;width:60px;height:60px;border-radius:30px;background:#e5531a}",
    `<header>Squurl sample</header>${colors(12, 357)}<div class="chat"></div>${WATCH}`,
  ),
  // A scroll bar that takes room of its own, as with a mouse.
  barred: page(
    "Barred",
    "::-webkit-scrollbar{width:16px;background:#c00}::-webkit-scrollbar-thumb{background:#600}",
    colors(5, 380),
  ),
  sidebar: page(
    "Sidebar",
    ".two{display:grid;grid-template-columns:220px 1fr}aside{position:sticky;top:20px;align-self:start;height:300px;padding:20px;background:#ffd9b8}h2{position:sticky;top:0;background:#fff}",
    `<header>Not stuck</header><div class="two"><aside>Contents</aside><main>${colors(9, 410)}</main></div>`,
  ),
  // A bar that a script fixes to the window once one has scrolled: the page under it jumps up.
  turning: page(
    "Turning",
    ".stuck{position:fixed;top:0;left:0;right:0}",
    `<header>Turns fixed</header>${colors(10, 390)}<script>addEventListener("scroll",()=>document.querySelector("header").classList.toggle("stuck",scrollY>60))</script>`,
  ),
  lazy: page(
    "Lazy",
    "img{display:block;width:900px;height:420px;opacity:0;transition:opacity .4s}img.in{opacity:1}",
    `${Array.from({ length: 10 }, (_, i) => `<h2>Picture ${i + 1}</h2><img loading="lazy" src="/${i}.svg" onload="this.classList.add('in')">`).join("")}`,
  ),
  feed: FEED(true),
  "feed-still": FEED(false),
  wide: page("Wide", "main{width:1800px}", `<main>${colors(6, 380)}</main>`),
  inner: page(
    "Inner",
    "body{display:flex;height:100vh;overflow:hidden}nav{width:200px;background:#222;color:#fff}main{flex:1;overflow-y:auto}header{position:sticky;top:0}",
    `<nav>Rail</nav><main><header>Stays</header>${colors(8, 333)}</main>`,
  ),
  "inner-still": page(
    "Inner",
    "body{margin-left:200px}",
    `<main><header>Stays</header>${colors(8, 333)}</main>`,
  ),
  panes: page(
    "Panes",
    "body{display:flex;height:100vh;overflow:hidden}main{flex:1;overflow-y:auto}",
    `<main>${colors(5, 333, "Left")}</main><main>${colors(5, 333, "Right")}</main>`,
  ),
  rtl: page("RTL", "", `<header>مرحبا</header>${colors(8, 371, "قسم")}`, 'dir="rtl" lang="ar"'),
  dark: page(
    "Dark",
    "section{background:#111!important;color:#eee;border-color:#333}body{background:#111}",
    colors(8, 389),
    'style="color-scheme:dark"',
  ),
  tall: page("Tall", "", colors(65, 400)),
  // Something comes in above once one has scrolled, and something else goes.
  changing: page(
    "Changing",
    "",
    `<div id="top"></div>${colors(5, 340)}<div id="mid" style="height:240px;background:#333"></div>${colors(8, 340, "Later")}<script>if(!location.search)addEventListener("scroll",()=>{if(scrollY>1000)document.getElementById("top").style.height="180px";if(scrollY>2400)document.getElementById("mid").style.height="60px"})</script>`,
  ),
  photo: page("Photo", "", noise(6000)),
  heavy: page("Heavy", "", noise(24_000)),
  short: page("Short", "", colors(1, 200)),
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`${i}.svg`, drawing(i)])),
};
