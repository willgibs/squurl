// Beside the counter in the focused view: which page of a PDF this is. The sign is also the way to
// any other: pressed, or with Option Command G as in Preview, its number is a field. Return goes
// there, Escape or leaving the field changes nothing.
import { Glass, modalOver, Tooltip } from "@squurl/ui";
import { BookOpen } from "lucide-react";
import {
  type CSSProperties,
  type ReactElement,
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { usePaletteCommands } from "../palette/registry.ts";
import { isMeta, onlyFirstReturn, take } from "./keys.ts";
import { pageNumber } from "./matchCaption.ts";
import { type PagesHandle, pageWords } from "./PdfPages.tsx";

/** Between the counter, the sign and the zoom capsule. */
const GAP = 8;
/** The G key by its letter: with Option held the key types another character. */
const G = 71;
/** More digits than any page has. */
const DIGITS = 7;

export function PageSign(p: {
  page: number;
  count: number;
  /** The pages, where they can be turned; without them the sign only says. */
  pages: RefObject<PagesHandle | null> | undefined;
  hold: { onPointerEnter(): void; onPointerLeave(): void };
}): ReactElement {
  const { page, count, pages } = p;
  const sign = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  /** What is typed; null while the sign only says the page. */
  const [typed, setTyped] = useState<string | null>(null);
  const open = typed !== null && pages !== undefined;

  // After the counter, whose width is its words'. Where the zoom capsule leaves too little room it
  // says less, and then stands under the counter: neither of them ever moves for it. The room is
  // for the field too, so that the sign stays where it was pressed.
  useLayoutEffect(() => {
    const el = sign.current;
    const beside = (of: string) => el?.parentElement?.querySelector<HTMLElement>(of);
    const counter = beside(".sq-focus-counter");
    if (!el || !counter) return;
    const left = counter.offsetLeft + counter.offsetWidth + GAP;
    const end = (beside(".sq-focus-zoom")?.offsetLeft ?? Number.POSITIVE_INFINITY) - GAP;
    const fits = () => left + el.offsetWidth <= end;
    el.dataset.widest = "";
    delete el.dataset.room;
    if (!fits()) el.dataset.room = "less";
    const below = !fits();
    if (below) el.dataset.room = "none";
    delete el.dataset.widest;
    el.style.left = `${below ? counter.offsetLeft : left}px`;
  });

  /** What has the focus back once the field closes by a key. */
  const from = useRef<HTMLElement | null>(null);
  const back = useRef(false);
  const layer = () => sign.current?.closest<HTMLElement>(".sq-morph");
  const ask = (of: HTMLElement | null) => {
    from.current = of;
    setTyped(String(page));
  };
  const close = () => {
    back.current = true;
    setTyped(null);
  };
  useLayoutEffect(() => {
    if (open) {
      field.current?.select();
      return;
    }
    if (!back.current) return;
    back.current = false;
    // The sign's own button is a new one.
    const to = from.current?.isConnected ? from.current : button.current;
    to?.focus({ preventScroll: true });
  }, [open]);

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (!isMeta(e) || !e.altKey || e.shiftKey || e.keyCode !== G) return;
    // From a field of the Inspector too, but not from what stands over the view.
    const t = e.target as HTMLElement;
    const over = t !== document.body && !layer()?.contains(t);
    const on = layer();
    if (over || (on && modalOver(on)) || document.querySelector("[role='menu']:not([hidden])"))
      return;
    take(e);
    if (open) field.current?.select();
    else ask(t === document.body ? (layer() ?? null) : t);
  });
  const reads = pages !== undefined;
  useEffect(() => {
    if (!reads) return;
    const key = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [reads]);

  // Go › Go to Page…, and the palette's.
  usePaletteCommands([
    {
      id: "focus.page",
      label: "Go to Page…",
      keywords: ["pdf"],
      shortcut: ["⌥", "⌘", "G"],
      icon: BookOpen,
      available: () => reads,
      run: () => {
        if (open) field.current?.select();
        else ask(layer() ?? null);
      },
    },
  ]);

  const way = (label: string, dir: 1 | -1, on: boolean) => (
    <button
      type="button"
      className="sq-visually-hidden"
      tabIndex={-1}
      aria-disabled={!on || undefined}
      onClick={() => on && pages?.current?.turn(dir)}
    >
      {label}
    </button>
  );
  const words = (number: ReactElement) => (
    <>
      <span className="sq-focus-pages-word">Page </span>
      {number} of {pageNumber(count)}
    </>
  );
  const said = words(<span className="sq-focus-pages-number">{pageNumber(page)}</span>);
  return (
    <Glass
      ref={sign}
      className="sq-focus-pages"
      material="chip"
      role="group"
      aria-label="Pages"
      style={{ "--sq-digits": String(count).length } as CSSProperties}
      {...p.hold}
    >
      {way("Previous Page", -1, page > 1)}
      <span>
        {open ? (
          <span className="sq-focus-pages-sign" data-open="">
            {words(
              <input
                ref={field}
                className="sq-focus-pages-field"
                // biome-ignore lint/a11y/noAutofocus: the sign was pressed to type here.
                autoFocus
                aria-label={`Go to Page, 1 to ${count}`}
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                value={typed}
                onChange={(e) => setTyped(e.target.value.replace(/\D/g, "").slice(0, DIGITS))}
                onBlur={(e) => {
                  // The window left for another app keeps the field, and it the focus.
                  if (document.activeElement !== e.currentTarget) setTyped(null);
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key !== "Enter" && e.key !== "Escape") return;
                  e.preventDefault();
                  e.stopPropagation();
                  if (e.repeat) return;
                  if (e.key === "Enter" && typed) pages.current?.to(Number(typed));
                  close();
                }}
              />,
            )}
          </span>
        ) : pages ? (
          <Tooltip content="Go to Page…" keys={["⌥", "⌘", "G"]}>
            <button
              ref={button}
              type="button"
              className="sq-unbutton sq-focus-pages-sign"
              aria-label={`${pageWords(page, count)}, Go to Page`}
              onKeyDown={onlyFirstReturn}
              // A press by hand leaves the keys with the view, one by key or VoiceOver comes back.
              onClick={(e) => ask(e.detail > 0 ? (layer() ?? null) : null)}
            >
              {said}
            </button>
          </Tooltip>
        ) : (
          <span className="sq-focus-pages-sign">{said}</span>
        )}
      </span>
      {way("Next Page", 1, page < count)}
    </Glass>
  );
}
