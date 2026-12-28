import type { Page } from "@playwright/test";

/** What a story's controls lack, each line naming the control. */
export interface Lacks {
  /** Pressed in less than 24 by 24 px about their middle. */
  small: string[];
  /** Two of one name in one group, which nobody can tell apart by ear. */
  twins: string[];
  /** How many stops one round of Tab has. */
  stops: number;
  /** With the focus they do not wear the one ring, or something cuts it off. */
  ringless: string[];
}

/** Marks that stand side by side with no room between, each with another way to the same end. */
const PACKED = [
  // The ends of a video's stretch, over the time: the arrow keys and [ ] move them too.
  ".sq-focus-end",
  // A picture's colors in one strip: each is also in the menu of its field.
  ".sq-inspector-strip > button",
];
/** Their focus shows otherwise. */
const OWN_SIGN = [
  // A caret, or the board's own ring on the thing that has the focus.
  "input:not([type='checkbox'], [type='radio']), textarea, [contenteditable='true'], .sq-board",
  // The lit row of a menu.
  "[role^='menuitem']",
  // Its list cuts it at every edge, so the line lies inside.
  ".sq-move-name",
  // The grid by itself, as only the workbench shows it: in the app the shell draws its cards' ring.
  ".sq-grid-card:not(.sq-shell *)",
  // What a story draws for itself.
  ":not([class*='sq-'])",
].join(", ");

/**
 * Reads every control that can be seen. `known` holds the kinds of control whose ring was looked
 * at in a story before, and is added to.
 */
export async function lacks(page: Page, known: Set<string>): Promise<Lacks> {
  const found = await page.evaluate(
    async ({ packed, ownSign, known }) => {
      const LEAST = 24;
      const CONTROLS =
        "a[href], button, input, textarea, select, [tabindex], [role='switch'], [role='slider']";
      const said = (el: Element): string => {
        const by = el.getAttribute("aria-labelledby")?.split(/\s+/) ?? [];
        const from = by.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
        return (from || el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 60);
      };
      const kind = (el: Element) =>
        `${el.tagName.toLowerCase()}.${[...el.classList].filter((c) => c.startsWith("sq-") && c !== "sq-reach").join(".")}`;
      const line = (el: Element, more = "") => `${kind(el)} "${said(el)}"${more}`;
      const inReach = (el: HTMLElement) =>
        !el.matches(":disabled, [data-base-ui-focus-guard]") &&
        el.closest("[inert], [aria-hidden='true']") === null &&
        el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
      /** What moves in it has come to its end. What goes round for ever is let go round. */
      const rest = (el: Element) =>
        Promise.all(
          el
            .getAnimations({ subtree: true })
            .filter(
              (a) =>
                a.playState === "running" && a.effect?.getComputedTiming().endTime !== Infinity,
            )
            .map((a) => a.finished.catch(() => undefined)),
        );
      await rest(document.documentElement);
      const all = [...document.querySelectorAll<HTMLElement>(CONTROLS)].filter(inReach);
      const at = (x: number, y: number) => document.elementFromPoint(x, y);

      const small: string[] = [];
      for (const el of all) {
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2 || (r.width >= LEAST && r.height >= LEAST)) continue;
        if (el.matches(packed) || !el.matches("a, button, [role='switch'], [role='slider']"))
          continue;
        // A link in a line of words is as tall as the line.
        if (el.localName === "a" && el.closest("p") && getComputedStyle(el).display === "inline")
          continue;
        const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
        const mine = (x: number, y: number) => el.contains(at(x, y));
        const inside = x > 12 && y > 12 && x < innerWidth - 12 && y < innerHeight - 12;
        if (!inside || !mine(x, y)) continue;
        const reach = LEAST / 2 - 1;
        const wide = r.width >= LEAST || (mine(x - reach, y) && mine(x + reach, y));
        const high = r.height >= LEAST || (mine(x, y - reach) && mine(x, y + reach));
        if (!wide || !high)
          small.push(line(el, ` ${Math.round(r.width)} by ${Math.round(r.height)}`));
      }

      const twins: string[] = [];
      const groups = new Map<Element, Set<string>>();
      const GROUP =
        "[role='group'], [role='toolbar'], [role='dialog'], [role='region'], [role='radiogroup'], section[aria-label], section[aria-labelledby], nav, aside, li, main";
      for (const el of all) {
        if (!el.matches("button, a[href], [role='switch'], [role='slider'], input, textarea"))
          continue;
        const group = el.parentElement?.closest(GROUP) ?? document.body;
        const names = groups.get(group) ?? new Set<string>();
        groups.set(group, names);
        const name = `${el.getAttribute("role") ?? el.localName} ${said(el)}`;
        if (said(el) && names.has(name)) twins.push(line(el));
        names.add(name);
      }

      const stops = all.filter((el) => el.tabIndex >= 0);
      const ringless: string[] = [];
      const kinds: string[] = [];
      // The recipe as the browser resolves it: one place to change it, the tokens.
      const probe = document.body.appendChild(document.createElement("div"));
      probe.style.boxShadow = "var(--sq-focus-ring)";
      const ring = getComputedStyle(probe).boxShadow;
      probe.remove();
      // A card that was clicked wears no ring, and a panel that came by itself wears it from the first
      // key on. This one says that the keys are in use, and does nothing else.
      const key = () =>
        (document.activeElement ?? document.body).dispatchEvent(
          new KeyboardEvent("keydown", { key: "F20", bubbles: true }),
        );
      key();
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      for (const el of stops) {
        if (el.matches(ownSign) || known.includes(kind(el)) || kinds.includes(kind(el))) continue;
        el.focus({ preventScroll: true });
        if (document.activeElement !== el || !el.matches(":focus-visible")) continue;
        kinds.push(kind(el));
        const parts = [el, ...el.querySelectorAll("*")].flatMap((p) =>
          [null, "::before", "::after"].map((x) => ({ p, s: getComputedStyle(p, x) })),
        );
        const wears = () => parts.find(({ s }) => s.boxShadow.includes(ring));
        // Some let it come in over a moment.
        if (!wears()) await rest(el);
        const lit = wears();
        if (!lit) {
          ringless.push(line(el));
          continue;
        }
        // It lies 3 px outside: whatever clips must leave it that room.
        const r = lit.p.getBoundingClientRect();
        for (let up = lit.p.parentElement; up && up !== document.body; up = up.parentElement) {
          const s = getComputedStyle(up);
          if (s.position === "fixed") break;
          const inset = /^inset\(([-\d.px ]+)\)$/.exec(s.clipPath)?.[1];
          if (!inset && !/hidden|clip|auto|scroll/.test(`${s.overflowX} ${s.overflowY}`)) continue;
          const box = up.getBoundingClientRect();
          // One to four lengths, as a margin has them; below zero they are room outside its box.
          const [t = 0, e = t, b = t, l = e] = (inset ?? "").split(" ").map(Number.parseFloat);
          const u = inset
            ? { top: box.top + t, right: box.right - e, bottom: box.bottom - b, left: box.left + l }
            : box;
          const seen = r.right > u.left && r.left < u.right && r.bottom > u.top && r.top < u.bottom;
          const cut = [r.left - u.left, u.right - r.right, r.top - u.top, u.bottom - r.bottom];
          // Scrolled half out of view it is cut with its control.
          if (seen && cut.every((room) => room >= 0) && cut.some((room) => room < 2.5))
            ringless.push(line(el, ` cut off by ${kind(up)}`));
        }
      }
      return { small, twins, stops: stops.length, ringless, kinds };
    },
    { packed: PACKED.join(", "), ownSign: OWN_SIGN, known: [...known] },
  );
  for (const kind of found.kinds) known.add(kind);
  const { small, twins, stops, ringless } = found;
  return { small, twins, stops, ringless };
}
