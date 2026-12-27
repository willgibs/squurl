// The second thing this extension runs in a page, and only while a person's press on Choose
// Pictures… is being answered (scripting.ts). It looks for what shows a picture and answers with
// the addresses, sizes and descriptions the page itself wrote there. It changes nothing; with
// `scroll` it scrolls the page to its end and back, since many pages load a picture only then.
// What the answer means, and what of it is fit to use, is decided outside the page
// (page-pictures.ts), where it counts as somebody else's text.

/** One thing that shows a picture, as the page writes it. */
export interface Written {
  kind: "img" | "ground" | "video";
  /** What addresses here are relative to. */
  base: string;
  /** The address in use, already whole. */
  now: string;
  /** Addresses that are written there and may not be in use yet: a script's own, kept for later. */
  later: string[];
  /** Every other plain address. */
  plain: string[];
  /** `srcset`s: of the sources that hold for this window, then its own. */
  sets: string[];
  /** The computed `background-image`. */
  css: string;
  poster: string;
  /** The picture's own size, 0 while unknown; then the size the page says it has. */
  size: [number, number];
  said: [number, number];
  /** The size it has on the page, 0 while it is out of sight. */
  box: [number, number];
  name: string;
}

export interface WrittenPage {
  things: Written[];
  /** Whether the page goes on below what was looked at. */
  tall: boolean;
}

/**
 * Runs in the page's top frame, in the extension's own world, and is sent there as its own text: it
 * may use nothing from outside itself. `scroll` is 1 to go through the page first; `most` is how
 * many things are looked at.
 */
export async function picturesInPage(scroll: number, most: number): Promise<WrittenPage> {
  const LONGEST = 16_384;
  const things = new Map<string, Written>();
  const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
  const frames = () =>
    Promise.race([
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
      pause(250),
    ]);
  const text = (raw: unknown) => (typeof raw === "string" && raw.length <= LONGEST ? raw : "");
  const said = (el: Element, name: string) => text(el.getAttribute(name));
  const all = (el: Element, ...names: string[]) =>
    names.map((name) => said(el, name)).filter((found) => found !== "");
  const two = (a: unknown, b: unknown): [number, number] => [Number(a) || 0, Number(b) || 0];

  const keep = (thing: Written) => {
    if (things.size >= most) return;
    const { kind, now, later, plain, sets, css, poster } = thing;
    things.set([kind, now, ...later, ...plain, ...sets, css, poster].join("\n"), thing);
  };

  /** The sources of a `<picture>` that hold for this window, or that show the same shape. */
  const sourcesOf = (el: Element, shape: number, view: Window): Element[] => {
    const parent = el.parentElement;
    if (parent?.localName !== "picture") return [];
    return [...parent.children].filter((source) => {
      if (source.localName !== "source") return false;
      const media = said(source, "media");
      if (media === "" || view.matchMedia(media).matches) return true;
      const [w, h] = two(said(source, "width"), said(source, "height"));
      return w > 0 && h > 0 && shape > 0 && Math.abs(w / h / shape - 1) < 0.02;
    });
  };

  const look = (root: Document | ShadowRoot, grounds: boolean, until: number) => {
    for (const el of root.querySelectorAll("*")) {
      if (things.size >= most || performance.now() > until) return;
      const inside =
        el.shadowRoot ??
        (el.localName.includes("-") ? chrome.dom?.openOrClosedShadowRoot(el as HTMLElement) : null);
      if (inside) look(inside, grounds, until);
      const view = el.ownerDocument.defaultView;
      if (view === null) continue;
      const box = el.getBoundingClientRect();
      const made: Written = {
        kind: "img",
        base: text(el.baseURI),
        now: "",
        later: [],
        plain: [],
        sets: [],
        css: "",
        poster: "",
        size: [0, 0],
        said: two(said(el, "width"), said(el, "height")),
        box: [box.width, box.height],
        name: (said(el, "alt") || said(el, "aria-label") || said(el, "title")).slice(0, 500),
      };
      if (el.localName === "img") {
        const img = el as HTMLImageElement;
        // One the page could not load itself shows nothing there either.
        if (img.complete && img.naturalWidth === 0 && img.currentSrc !== "") continue;
        const shape = img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 0;
        made.size = [img.naturalWidth, img.naturalHeight];
        made.now = text(img.currentSrc);
        made.plain = all(img, "src");
        made.later = all(img, "data-src", "data-lazy-src", "data-original", "data-lazy");
        made.sets = [...sourcesOf(img, shape, view), img].flatMap((from) =>
          all(from, "srcset", "data-srcset", "data-lazy-srcset"),
        );
        keep(made);
      } else if (el.localName === "image") {
        made.plain = all(el, "href", "xlink:href");
        keep(made);
      } else if (el.localName === "video") {
        const video = el as HTMLVideoElement;
        made.kind = "video";
        made.size = [video.videoWidth, video.videoHeight];
        made.now = text(video.currentSrc);
        made.plain = [
          ...all(video, "src", "data-src"),
          ...[...video.querySelectorAll("source")].flatMap((from) => all(from, "src", "data-src")),
        ];
        made.poster = text(video.poster);
        keep(made);
      } else if (el.localName === "iframe") {
        // Only a frame of the page's own site can be looked into; any other gives nothing.
        let within: Document | null = null;
        try {
          within = (el as HTMLIFrameElement).contentDocument;
        } catch {}
        if (within !== null) look(within, grounds, until);
      }
      if (!grounds || box.width < 100 || box.height < 48) continue;
      for (const part of [undefined, "::before", "::after"]) {
        const style = view.getComputedStyle(el, part);
        const css = text(style.backgroundImage);
        if (!css.includes("url(")) continue;
        // A small tile laid side by side is a texture and no picture.
        const tiled = style.backgroundSize === "auto" && style.backgroundRepeat === "repeat";
        if (!tiled) keep({ ...made, kind: "ground", now: "", later: [], plain: [], sets: [], css });
      }
    }
  };

  const page = document.scrollingElement ?? document.documentElement;
  const goesOn = (el: Element) => el.scrollHeight > el.clientHeight * 1.2;
  /** The page, or where it does not scroll itself, the largest part of it that does. */
  const mover = (): Element | undefined => {
    if (goesOn(page)) return page;
    let best: Element | undefined;
    let size = (innerWidth * innerHeight) / 3;
    for (const el of document.querySelectorAll("*")) {
      const own = el.clientWidth * el.clientHeight;
      if (own <= size || !goesOn(el)) continue;
      if (!/auto|scroll/.test(getComputedStyle(el).overflowY)) continue;
      best = el;
      size = own;
    }
    return best;
  };

  const part = mover();
  let tall = part !== undefined;
  if (scroll === 1 && part !== undefined) {
    const [left, top] = [part.scrollLeft, part.scrollTop];
    const late = performance.now() + 9_000;
    try {
      for (let screens = 0; screens < 40 && performance.now() < late; screens += 1) {
        // A list that keeps only what is in sight is read as it goes by.
        look(document, false, performance.now() + 300);
        const before = part.scrollTop;
        const next = before + Math.max(200, part.clientHeight * 0.9);
        part.scrollTo({ top: next, behavior: "instant" });
        await frames();
        await pause(120);
        tall = part.scrollTop > before + 1;
        if (!tall) break;
      }
      await pause(300);
    } finally {
      part.scrollTo({ left, top, behavior: "instant" });
    }
  }
  look(document, true, performance.now() + 2_000);
  return { things: [...things.values()], tall };
}
