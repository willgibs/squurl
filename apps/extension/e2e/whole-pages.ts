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

export const PAGES: Record<string, string> = {
  sticky: page(
    "Sticky",
    "html{scroll-behavior:smooth}header{position:sticky;top:0;z-index:9}.chat{position:fixed;right:20px;bottom:20px;width:60px;height:60px;border-radius:30px;background:#e5531a}",
    `<header>Squurl sample</header>${colors(12, 357)}<div class="chat"></div>${WATCH}`,
  ),
};
