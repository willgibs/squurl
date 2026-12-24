// The one thing this extension ever runs in a page, and only while a person's press on Capture
// Whole Page is being answered (scripting.ts). It measures, scrolls, hides what sticks to the
// window and puts everything back. It reads no text, no field and no address, and returns numbers.

/** What `inPage` is asked for. */
export const STEP = { begin: 0, go: 1, stands: 2, taken: 3, end: 4 } as const;

/** What is read: the page, one part of it that scrolls, or only what the window shows. */
export const READS = { page: 0, part: 1, window: 2 } as const;

/**
 * Runs in the page's top frame, in the extension's own world: the page's scripts see a scroll and
 * nothing else. The styles are a sheet of its own that finds its elements by their place, so no
 * element is changed, and a timer takes it away again should the worker never come back.
 *
 * It is sent to the page as its own text, so it may use nothing from outside itself.
 *
 * - `begin`: chooses what to read and answers [what, left, top, width, height, window width, window
 *   height, pixels to the point, height of the content, whether it is wider than the window].
 * - `go`: brings the content's point `at` to the top and lets it settle. Answers [the point that is
 *   there now, where the content ends, whether that is the end].
 * - `stands`: whether the content still stands at `at`: [1] or [0].
 * - `taken`: the same after the picture, which then counts as taken.
 * - `end`: puts everything back.
 *
 * Points are those of the finished picture: `shift` is what has come in or gone above since.
 */
export function inPage(step: number, at: number): number[] | Promise<number[]> {
  type Root = Document | ShadowRoot;
  interface Reading {
    /** The part that scrolls, or undefined for the page itself. */
    part: Element | undefined;
    sheets: Map<Root, CSSStyleSheet>;
    /** Things fixed to the window that a picture already shows. */
    seen: Set<Element>;
    /** What would stick, made to stand at its own place. */
    still: Set<Element>;
    first: boolean;
    marks: [Element, number][];
    shift: number;
    from: [number, number];
    /** The content's height at the last look, to see whether it grows at its end. */
    height: number;
    grows: boolean;
    timer: ReturnType<typeof setTimeout> | undefined;
  }
  const world = globalThis as { squurlReading?: Reading | undefined };
  const page = document.scrollingElement ?? document.documentElement;
  const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
  // A tab that is out of sight draws no frame, so none is waited for longer than this.
  const frames = () =>
    Promise.race([
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
      pause(250),
    ]);

  const putBack = (reading: Reading) => {
    clearTimeout(reading.timer);
    for (const [root, sheet] of reading.sheets) {
      root.adoptedStyleSheets = root.adoptedStyleSheets.filter((other) => other !== sheet);
    }
    const [left, top] = reading.from;
    (reading.part ?? page).scrollTo({ left, top, behavior: "instant" });
    if (world.squurlReading === reading) world.squurlReading = undefined;
  };

  /** Every element, those in open shadow roots too. */
  const everything = () => {
    const found: Element[] = [];
    const roots: Root[] = [document];
    for (let root = roots.pop(); root !== undefined; root = roots.pop()) {
      for (const element of root.querySelectorAll("*")) {
        found.push(element);
        if (element.shadowRoot !== null) roots.push(element.shadowRoot);
      }
    }
    return found;
  };

  /** A selector for exactly this element, by its place among its siblings all the way up. */
  const place = (element: Element) => {
    const steps: string[] = [];
    for (let e: Element | null = element; e !== null; e = e.parentElement) {
      if (e === document.documentElement) steps.unshift(":root");
      else {
        let n = 1;
        for (let s = e.previousElementSibling; s !== null; s = s.previousElementSibling) n += 1;
        const top = e.parentElement === null ? ":not(* > *)" : "";
        steps.unshift(`:nth-child(${n})${top}`);
      }
    }
    // Ids nothing has, so that it weighs more than the page's own rules.
    return `${steps.join(">")}:not(#\\9):not(#\\9)`;
  };

  const windowPart = (element: Element) => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    const width = Math.min(right, innerWidth) - Math.max(left, 0);
    const height = Math.min(bottom, innerHeight) - Math.max(top, 0);
    return width > 0 && height > 0 ? { width, height } : { width: 0, height: 0 };
  };

  const styles = (reading: Reading) => {
    const rules = new Map<Root, string[]>();
    const rule = (element: Element, of: (selector: string) => string) => {
      const root = element.getRootNode() as Root;
      const list = rules.get(root) ?? [];
      list.push(of(place(element)));
      rules.set(root, list);
    };
    const { part } = reading;
    const scroller = part ?? document.documentElement;
    const [wide, inner] = part ? [part.clientWidth, (part as HTMLElement).offsetWidth] : [0, 0];
    // Bars that lie over the page and take no room of their own would be in the pictures.
    const over = part ? inner - wide < 8 : innerWidth === page.clientWidth;
    rule(
      scroller,
      (s) =>
        `${s}{scroll-behavior:auto!important;scroll-snap-type:none!important;overflow-anchor:none!important${over ? ";scrollbar-width:none!important" : ""}}`,
    );
    for (const element of everything()) {
      const { position } = getComputedStyle(element);
      if (position === "sticky" && !reading.still.has(element)) {
        // It stands at its own place in the page, if it is this scroll that it sticks to.
        let up = element.parentElement;
        while (up !== null && up !== part && up !== document.body) {
          if (/auto|scroll|hidden/.test(getComputedStyle(up).overflowY)) break;
          up = up.parentElement;
        }
        if (up !== null && up !== (part ?? document.body)) continue;
        reading.still.add(element);
      } else if (position === "fixed") {
        if (reading.first || element.contains(part ?? null)) continue;
        const { width, height } = windowPart(element);
        if (width === 0 || height === 0) continue;
        const large = width >= innerWidth / 2 && height >= innerHeight / 2;
        // A ground that fills the window behind the page belongs in every picture.
        const middle = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
        const fills = width >= innerWidth * 0.9 && height >= innerHeight * 0.9;
        if (fills && (middle === null || !element.contains(middle))) continue;
        // A whole section that is held still while one scrolls is shown once, where it first is.
        if (large && !reading.seen.has(element)) continue;
        rule(element, (s) => `${s},${s} *{visibility:hidden!important;transition:none!important}`);
        continue;
      }
      if (!reading.still.has(element)) continue;
      rule(
        element,
        (s) =>
          `${s}{position:relative!important;inset:auto!important;isolation:isolate;transition:none!important}`,
      );
    }
    for (const [root, list] of rules) {
      let sheet = reading.sheets.get(root);
      if (sheet === undefined) {
        sheet = new CSSStyleSheet();
        reading.sheets.set(root, sheet);
      }
      sheet.replaceSync(list.join("\n"));
      // A page that sets its own list anew loses this one, so it is looked for each time.
      if (!root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets.push(sheet);
    }
    for (const [root, sheet] of reading.sheets) if (!rules.has(root)) sheet.replaceSync("");
  };

  const scroller = (reading: Reading) => reading.part ?? page;
  const topOf = (element: Element, reading: Reading) =>
    element.getBoundingClientRect().top + scroller(reading).scrollTop;

  /** How far most of what was in the last picture has moved since, down being more. */
  const moved = (reading: Reading) => {
    const votes = new Map<number, number>();
    for (const [element, was] of reading.marks) {
      if (!element.isConnected || element.getClientRects().length === 0) continue;
      const by = Math.round((topOf(element, reading) - was) * 2) / 2;
      votes.set(by, (votes.get(by) ?? 0) + 1);
    }
    let best = 0;
    for (const [by, count] of votes) if (count > (votes.get(best) ?? 0)) best = by;
    return best;
  };

  /** Pictures on screen that are still on their way, and movements that will end. */
  const busy = () => {
    for (const image of document.images) {
      if (!image.complete && windowPart(image).height > 0) return true;
    }
    return document.getAnimations().some((animation) => {
      const effect = animation.effect;
      return (
        animation.playState === "running" &&
        effect instanceof KeyframeEffect &&
        Number(effect.getComputedTiming().endTime) < 5000 &&
        effect.target !== null &&
        windowPart(effect.target).height > 0
      );
    });
  };

  const begin = (): number[] => {
    if (world.squurlReading !== undefined) putBack(world.squurlReading);
    const window = innerWidth * innerHeight;
    const parts: { element: Element; area: number }[] = [];
    let frame = false;
    for (const element of everything()) {
      if (element === page || element.tagName === "TEXTAREA") continue;
      const { width, height } = windowPart(element);
      const area = width * height;
      if (element.tagName === "IFRAME" && area >= window / 2) frame = true;
      if (area === 0 || element.scrollHeight - element.clientHeight <= 1) continue;
      if (!/auto|scroll/.test(getComputedStyle(element).overflowY)) continue;
      parts.push({ element, area });
    }
    parts.sort((a, b) => b.area - a.area);
    const [main, second] = parts;
    const plain =
      main !== undefined &&
      main.area >= window / 2 &&
      (second === undefined ||
        main.element.contains(second.element) ||
        second.area < main.area / 2);
    const room = page.scrollHeight - page.clientHeight;
    const own = room > innerHeight / 4 || (room > 1 && !plain);
    const pinched = (visualViewport?.scale ?? 1) > 1.01;
    const part = !own && plain && !pinched ? main.element : undefined;
    const shown = pinched || (!own && part === undefined && (frame || parts.length > 0));
    const box = part?.getBoundingClientRect();
    const target = part ?? page;
    const across = getComputedStyle(part ?? document.documentElement).overflowX;
    const body = part ? "visible" : getComputedStyle(document.body ?? page).overflowX;
    const wide =
      !/hidden|clip/.test(across + body) &&
      target.scrollWidth - target.clientWidth > target.clientWidth / 20;
    world.squurlReading = {
      part,
      sheets: new Map(),
      seen: new Set(),
      still: new Set(),
      first: true,
      marks: [],
      shift: 0,
      from: [target.scrollLeft, target.scrollTop],
      height: target.scrollHeight,
      grows: false,
      timer: undefined,
    };
    const fills = part !== undefined && target.clientWidth * target.clientHeight >= window * 0.95;
    return [
      shown ? 2 : part === undefined || fills ? 0 : 1,
      box === undefined ? 0 : box.left + target.clientLeft,
      box === undefined ? 0 : box.top + target.clientTop,
      target.clientWidth,
      target.clientHeight,
      innerWidth,
      innerHeight,
      devicePixelRatio,
      target.scrollHeight,
      wide ? 1 : 0,
    ];
  };

  const go = async (reading: Reading): Promise<number[]> => {
    const target = scroller(reading);
    const most = () => target.scrollHeight - target.clientHeight;
    const atEnd = () => target.scrollTop >= most() - 1;
    const bring = async () => {
      const want = Math.max(0, at + reading.shift);
      // The page's own heights are rounded, so for its end the browser finds the last fraction.
      const top = want >= most() - 1 ? target.scrollHeight : want;
      const before = target.scrollTop;
      if (Math.abs(before - top) <= 0.6) return;
      target.scrollTo({ top, behavior: "instant" });
      if (target.scrollTop !== before) await frames();
    };
    if (reading.first) styles(reading);
    await bring();
    for (let waited = 0; busy() && waited < 1500; waited += 50) await pause(50);
    // More may come once the end is near. One that has grown before gets longer for it.
    if (!reading.first || target.scrollTop > 0) {
      const before = target.scrollHeight;
      for (let waited = 0; atEnd() && waited < (reading.grows ? 1600 : 700); waited += 50) {
        await pause(50);
      }
      if (target.scrollHeight > before) reading.grows = true;
    }
    for (let turn = 0; turn < 4; turn += 1) {
      reading.shift += moved(reading);
      const by = reading.shift;
      reading.marks = reading.marks.map(([element]) => [element, topOf(element, reading)]);
      await bring();
      styles(reading);
      await frames();
      if (moved(reading) === 0 && by === reading.shift) break;
    }
    return [target.scrollTop - reading.shift, target.scrollHeight - reading.shift, atEnd() ? 1 : 0];
  };

  const stands = (reading: Reading) =>
    Math.abs(scroller(reading).scrollTop - reading.shift - at) <= 0.6 && moved(reading) === 0;

  const taken = (reading: Reading): number[] => {
    const target = scroller(reading);
    if (!stands(reading)) return [0];
    const box = reading.part?.getBoundingClientRect();
    const [left, top] = [box?.left ?? 0, box?.top ?? 0];
    const marks = new Set<Element>();
    for (const y of [0.2, 0.4, 0.6, 0.8, 0.97]) {
      for (const x of [0.1, 0.3, 0.5, 0.7, 0.9]) {
        const hit = document.elementFromPoint(
          left + target.clientWidth * x,
          top + target.clientHeight * y,
        );
        if (hit === null || hit === target || hit === document.body) continue;
        if (hit === document.documentElement) continue;
        let fixed = false;
        for (let e: Element | null = hit; e !== null && !fixed && e !== reading.part; ) {
          fixed = getComputedStyle(e).position === "fixed";
          e = e.parentElement;
        }
        if (!fixed) marks.add(hit);
      }
    }
    reading.marks = [...marks].map((element) => [element, topOf(element, reading)]);
    for (const element of everything()) {
      if (getComputedStyle(element).position === "fixed" && windowPart(element).height > 0) {
        reading.seen.add(element);
      }
    }
    reading.first = false;
    return [1];
  };

  if (step === 0) {
    const answer = begin();
    const reading = world.squurlReading;
    if (reading) reading.timer = setTimeout(() => putBack(reading), 12_000);
    return answer;
  }
  const reading = world.squurlReading;
  // Another page stands here by now, or everything was put back already.
  if (reading === undefined) return [];
  if (step === 4) {
    putBack(reading);
    return [1];
  }
  clearTimeout(reading.timer);
  reading.timer = setTimeout(() => putBack(reading), 12_000);
  if (step === 2) return [stands(reading) ? 1 : 0];
  return step === 1 ? go(reading) : taken(reading);
}
