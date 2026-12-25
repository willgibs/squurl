/**
 * Runs in the page before anything of its own. When sizes that a ResizeObserver watches go on
 * changing while they are being told, the browser leaves the rest for the next frame and says
 * "ResizeObserver loop completed with undelivered notifications", but not whose they are. Here the
 * page says it in the log beside that message, by which a walk fails as it does by the message:
 * which boxes were left, what they had been told, who watches them, and who was told in that frame.
 */
export function sayWhichSizes(): void {
  type Size = { w: number; h: number };
  /** What it was told last; null before the first time. */
  interface Watched {
    told: Size | null;
  }
  const Own = window.ResizeObserver;
  const all = new Set<Named>();
  /** The observers told since the last frame, and those made or given a box meanwhile. */
  let frame: string[] = [];
  let telling = "";
  const round = (w: number, h: number): Size => ({
    w: Math.round(w * 100) / 100,
    h: Math.round(h * 100) / 100,
  });
  /** The room inside its padding, which is what is told, as laid out: a transform is no change. */
  const sizeOf = (el: Element): Size => {
    const s = getComputedStyle(el);
    const sum = (...lengths: string[]) =>
      lengths.reduce((all, length) => all + (Number.parseFloat(length) || 0), 0);
    const [w, h] = [sum(s.width), sum(s.height)];
    if (s.boxSizing !== "border-box") return round(w, h);
    return round(
      Math.max(0, w - sum(s.paddingLeft, s.paddingRight, s.borderLeftWidth, s.borderRightWidth)),
      Math.max(0, h - sum(s.paddingTop, s.paddingBottom, s.borderTopWidth, s.borderBottomWidth)),
    );
  };
  const named = (el: Element) =>
    `${el.localName}${[...el.classList].map((name) => `.${name}`).join("")}`;
  const noted = (what: string) => {
    if (frame.length === 0) requestAnimationFrame(() => setTimeout(() => (frame = [])));
    frame.push(what);
  };

  class Named extends Own {
    readonly boxes = new Map<Element, Watched>();
    /** Where in the built page it was made, below this constructor. */
    readonly by = (new Error().stack ?? "")
      .split("\n")
      .filter((line) => /\/assets\//.test(line))
      .slice(0, 3)
      .map((line) => line.trim().replace(/https?:\/\/[^/]*\/assets\//, ""))
      .join(" < ");

    constructor(tell: ResizeObserverCallback) {
      super((entries, observer) => {
        for (const {
          target,
          contentRect: { width, height },
        } of entries) {
          const box = this.boxes.get(target);
          if (box) box.told = round(width, height);
        }
        const whom = entries.map((entry) => named(entry.target)).join(", ");
        noted(`told ${whom} [${this.by}]`);
        telling = this.by;
        try {
          tell(entries, observer);
        } finally {
          telling = "";
        }
      });
      all.add(this);
    }
    override observe(el: Element, options?: ResizeObserverOptions): void {
      // Browsers pass over one that is watched already.
      if (this.boxes.has(el)) return;
      if (telling) noted(`${named(el)} watched anew by [${this.by}] while [${telling}] was told`);
      this.boxes.set(el, { told: null });
      super.observe(el, options);
    }
    override unobserve(el: Element): void {
      this.boxes.delete(el);
      super.unobserve(el);
    }
    override disconnect(): void {
      this.boxes.clear();
      super.disconnect();
    }
  }
  window.ResizeObserver = Named;

  const words = ({ w, h }: Size) => `${w} by ${h}`;
  window.addEventListener("error", ({ message }) => {
    if (!message.includes("ResizeObserver loop")) return;
    const left: string[] = [];
    for (const one of all)
      for (const [el, { told }] of one.boxes) {
        // One that has left the page and is still watched is of no size, as is one never told.
        const now = el.isConnected ? sizeOf(el) : { w: 0, h: 0 };
        const { w, h } = told ?? { w: 0, h: 0 };
        if (w === now.w && h === now.h) continue;
        const was = told ? `told ${words(told)}` : "not told yet";
        const is = el.isConnected ? `is ${words(now)}` : "has left the page";
        left.push(`${named(el)} ${is}, ${was} [${one.by}]`);
      }
    console.error(
      `Sizes left for the next frame: ${left.join("; ") || "none that differ by now"}. In this one: ${frame.join("; ") || "nothing"}`,
    );
  });
}
