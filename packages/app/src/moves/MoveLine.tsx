// The line at the window's foot while folders come in, or the pictures of links do: one glass capsule
// in the toast's place that says how far it is and lets go of it again. It stays in its place from the
// first word to the last; only what it says changes. Numbers are never read aloud on their way: each
// new state is, once.
import type { ItemID, MoveFile } from "@squurl/api/types";
import {
  Button,
  cleanUntrustedText,
  Icon,
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@squurl/ui";
import { X } from "lucide-react";
import {
  type ReactElement,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type LineAct, type LineWords, NAMES_MORE } from "./words.ts";

const LABEL: Record<Exclude<LineAct, "close">, string> = {
  cancel: "Cancel",
  stop: "Stop",
  goOn: "Go On",
  byColor: "See By Color",
  undo: "Undo",
  show: "Show",
};

export interface NamedFiles {
  files: readonly MoveFile[];
  truncated: boolean;
}

export interface MoveLineProps {
  /** What it tells of, for assistive technology. */
  label: string;
  /** What stands over the two groups' names. */
  titles: { readonly there: string; readonly failed: string };
  words: LineWords;
  /** Another one is another state: its words come in, and the capsule takes their width. */
  state: string;
  open: boolean;
  /** Something lies over the page: the line waits under it, out of reach. */
  covered: boolean;
  /** Another line has the foot: this one stands over it. */
  over?: boolean | undefined;
  onAct(act: LineAct): void;
  /** The names behind each group. */
  files(group: "there" | "failed"): Promise<NamedFiles>;
  onOpenItem(id: ItemID): void;
  /** A pointer or the keyboard is on it, or its names are open. */
  onHeld(held: boolean): void;
}

export function MoveLine(p: MoveLineProps): ReactElement {
  const { words, state, open, covered } = p;
  const [over, setOver] = useState(false);
  const [names, setNames] = useState<"there" | "failed" | null>(null);
  const held = over || names !== null;
  const { onHeld } = p;
  useEffect(() => onHeld(held), [onHeld, held]);
  const box = useRef<HTMLElement>(null);
  useSizeOf(box, state);
  const away = !open || covered;
  const group = (which: "there" | "failed", text: string | undefined) =>
    text ? (
      <Popover open={names === which} onOpenChange={(to) => setNames(to ? which : null)}>
        <PopoverTrigger
          render={
            <button type="button" className="sq-unbutton sq-move-group sq-reach">
              {text}
            </button>
          }
        />
        <PopoverContent
          title={p.titles[which]}
          side="top"
          align="center"
          // Clear of the line's first row.
          sideOffset={36}
          className="sq-move-names"
        >
          <Names which={which} files={p.files} onOpenItem={p.onOpenItem} />
        </PopoverContent>
      </Popover>
    ) : null;
  return (
    <div
      className="sq-move-line"
      data-open={open ? "" : undefined}
      data-covered={covered ? "" : undefined}
      data-over={p.over ? "" : undefined}
    >
      <section
        ref={box}
        className="sq-glass sq-move-capsule"
        aria-label={p.label}
        inert={away}
        onPointerEnter={() => setOver(true)}
        onPointerLeave={() => setOver(false)}
        onFocus={() => setOver(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setOver(false);
        }}
      >
        <div key={state} className="sq-move-row">
          {words.part === undefined ? null : <Ring part={words.part} label={words.title} />}
          <div className="sq-move-words">
            <span className="sq-move-title">{words.title}</span>
            {words.count ? (
              <span className="sq-move-count">
                <span>{words.count}</span>
                <span aria-hidden="true">{words.widest}</span>
              </span>
            ) : null}
            {words.there || words.failed || words.note ? (
              <div className="sq-move-more">
                {group("there", words.there)}
                {group("failed", words.failed)}
                {words.note ? <span>{words.note}</span> : null}
              </div>
            ) : null}
          </div>
          <div className="sq-move-acts">
            {words.acts.map((act) =>
              act === "close" ? (
                <IconButton key={act} size={28} label="Close" onClick={() => p.onAct(act)}>
                  <Icon icon={X} size={14} />
                </IconButton>
              ) : (
                <Button key={act} variant="quiet" onClick={() => p.onAct(act)}>
                  {LABEL[act]}
                </Button>
              ),
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

/** How far it is, as a ring that closes: 16 px, in ink. */
function Ring({ part, label }: { part: number; label: string }): ReactElement {
  const at = Math.max(0, Math.min(1, part));
  return (
    <svg
      className="sq-move-ring"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.floor(at * 100)}
    >
      <circle cx="8" cy="8" r="6.5" pathLength="1" />
      <circle cx="8" cy="8" r="6.5" pathLength="1" style={{ strokeDashoffset: 1 - at }} />
    </svg>
  );
}

/** The capsule goes from the size of one state to the next one's, about its middle. */
function useSizeOf(box: RefObject<HTMLElement | null>, state: string): void {
  const last = useRef<{ width: number; height: number } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured as the state changes.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const from = last.current;
    const size = () => ({ width: el.offsetWidth, height: el.offsetHeight });
    const to = size();
    last.current = to;
    const still = from?.width === to.width && from.height === to.height;
    if (!from || still || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const style = getComputedStyle(el);
    const px = ({ width, height }: typeof to) => ({ width: `${width}px`, height: `${height}px` });
    el.animate([px(from), px(to)], {
      duration: Number.parseFloat(style.getPropertyValue("--sq-dur-bar-in")) || 220,
      easing: style.getPropertyValue("--sq-ease-travel").trim() || "ease-out",
    });
    return () => {
      // Where it is as the next one comes: the way goes on from there.
      last.current = el.isConnected ? size() : to;
    };
  }, [state]);
}

function Names({
  which,
  files,
  onOpenItem,
}: {
  which: "there" | "failed";
  files: MoveLineProps["files"];
  onOpenItem(id: ItemID): void;
}): ReactElement {
  const [named, setNamed] = useState<NamedFiles | null | undefined>();
  useEffect(() => {
    let live = true;
    files(which).then(
      (read) => live && setNamed(read),
      () => live && setNamed(null),
    );
    return () => {
      live = false;
    };
  }, [files, which]);
  if (named === undefined) return <div className="sq-move-names-coming" />;
  if (named === null) return <p className="sq-move-names-note">The names could not be read.</p>;
  return (
    <>
      <ul className="sq-move-names-list">
        {named.files.map(({ name, folder, itemId }, i) => {
          const words = (
            <>
              <span>{cleanUntrustedText(name, 255)}</span>
              <span>{cleanUntrustedText(folder, 60)}</span>
            </>
          );
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: names can repeat, and the list never changes.
            <li key={i}>
              {itemId ? (
                <button
                  type="button"
                  className="sq-unbutton sq-move-name"
                  onClick={() => onOpenItem(itemId)}
                >
                  {words}
                </button>
              ) : (
                <div className="sq-move-name">{words}</div>
              )}
            </li>
          );
        })}
      </ul>
      {named.truncated ? <p className="sq-move-names-note">{NAMES_MORE}</p> : null}
    </>
  );
}
