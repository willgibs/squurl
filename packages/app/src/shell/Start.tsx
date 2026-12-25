// The start: what an empty library shows. Squurl's mark, one line and two ways in, over the first
// pictures of the sample library, which rise from the window's foot under one glass button. It
// covers the library's page, whose grid waits behind it; useStart.tsx says when it comes and goes.
import type { Item, ItemID } from "@squurl/api/types";
import { type Spring, springEasing } from "@squurl/tokens";
import { AgentMark, BrandMark, Button, Icon } from "@squurl/ui";
import { FolderInput, Globe, Image as ImageIcon } from "lucide-react";
import {
  type CSSProperties,
  type ReactElement,
  type Ref,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cssColor, type LayoutRow, type Rect } from "../grid/index.ts";
import type { SampleSession } from "../host.ts";
import { onResize } from "../resize.ts";
import { noteHeightOf, plainHeight } from "./cardWords.tsx";
import { START_TEXT, START_TEXT_FOLDERS, START_TITLE, TRY_SAMPLES } from "./firstLaunch.ts";
import { GAP, PAD } from "./gridRoom.ts";
import { type StartPlace, startPlaces } from "./startLayout.ts";
import { CARD_WIDTH, type CardSize } from "./views.ts";

/** What the start's buttons do. */
export interface StartWays {
  /** Settings on Browser. */
  onBrowser(): void;
  /** Settings on Agents: the second way where no folder can be chosen (a browser). */
  onAgents(): void;
  /** Asks for a folder to bring in: the first way, where the host has a picker. */
  onFolder?: (() => void) | undefined;
  /** Opens the sample library; absent where it cannot open. */
  onSamples?: (() => void) | undefined;
}

/** The samples' first rows as their grid has them, with the records that hold their pictures. */
export interface FirstPictures {
  rows: readonly LayoutRow<ItemID>[];
  items: ReadonlyMap<ItemID, Item>;
  mediaUrl: SampleSession["mediaUrl"];
}

/** How the start goes: its pictures lifted into the grid, let down for a first save, or left. */
export type StartExit = "lift" | "land" | "leave";

/** Slow enough to be watched, and settled without a bounce. */
const RISE: Spring = { stiffness: 120, damping: 22 };
/** The longest the pictures wait for each other before they rise, ms. */
const PATIENCE = 1500;

export interface StartProps {
  ways: StartWays;
  /** Undefined until they are read; null where there are none. */
  pictures: FirstPictures | null | undefined;
  /** The grid's own, so the pictures stand in its columns. */
  columns: number;
  size: CardSize;
  /** Over the whole window: the sidebar and the toolbar's controls are away. */
  whole: boolean;
  /** A first save is in and being drawn: the button goes, and its toast has the place. */
  saved: boolean;
  /** Nothing was ever saved: the first save takes its time. */
  first: boolean;
  exit: StartExit | null;
  ref: Ref<HTMLElement>;
  /** Where the pictures are in the window, those past its foot too. */
  places: Ref<() => Map<ItemID, Rect>>;
}

export function Start(p: StartProps): ReactElement {
  const { ways, pictures, exit } = p;
  // Its parts take no press and no focus as they leave (start.css says what a press then reaches).
  const leaving = exit !== null;
  const title = useId();
  const samples = ways.onSamples;
  return (
    <section
      ref={p.ref}
      className="sq-shell-start"
      aria-labelledby={title}
      aria-hidden={leaving || undefined}
      tabIndex={-1}
      data-whole={p.whole ? "" : undefined}
      data-samples={samples ? "" : undefined}
      data-saved={p.saved ? "" : undefined}
      data-exit={exit ?? undefined}
      data-first={p.first ? "" : undefined}
    >
      <span className="sq-shell-start-drag" data-drag-region="" aria-hidden="true" />
      <div className="sq-shell-start-words" inert={leaving}>
        <span className="sq-shell-start-mark">
          <BrandMark height={40} />
        </span>
        <h2 id={title} className="sq-shell-start-title">
          {START_TITLE}
        </h2>
        <p className="sq-shell-start-text">{ways.onFolder ? START_TEXT_FOLDERS : START_TEXT}</p>
        <div className="sq-shell-start-ways">
          {ways.onFolder ? (
            <Button icon={<Icon icon={FolderInput} size={14} />} onClick={ways.onFolder}>
              Bring In a Folder…
            </Button>
          ) : null}
          <Button icon={<Icon icon={Globe} size={14} />} onClick={ways.onBrowser}>
            Save from Your Browser
          </Button>
          {ways.onFolder ? null : (
            <Button icon={<AgentMark size={14} />} onClick={ways.onAgents}>
              Connect an Agent App
            </Button>
          )}
        </div>
      </div>
      {samples && pictures ? (
        <Band
          pictures={pictures}
          columns={p.columns}
          size={p.size}
          places={p.places}
          onPress={samples}
          inert={leaving}
        />
      ) : null}
      {samples ? (
        <Button
          variant="glass"
          className="sq-shell-start-try"
          icon={<Icon icon={ImageIcon} />}
          inert={leaving || p.saved}
          onClick={samples}
        >
          {TRY_SAMPLES}
        </Button>
      ) : null}
      {samples && pictures === undefined ? <span data-settling="" hidden /> : null}
    </section>
  );
}

/** The pictures at the window's foot. They wait until those in view can be drawn, then rise. */
function Band({
  pictures,
  columns,
  size,
  places,
  onPress,
  inert,
}: {
  pictures: FirstPictures;
  columns: number;
  size: CardSize;
  places: StartProps["places"];
  onPress(): void;
  inert: boolean;
}): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<{ width: number; height: number; grid: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    const area = el?.closest<HTMLElement>(".sq-shell-grid-area");
    if (!el || !area) return;
    const read = () =>
      setRoom({
        width: el.clientWidth,
        height: el.clientHeight,
        grid: area.clientWidth - 2 * PAD,
      });
    return onResize([el, area], read);
  }, []);

  const { rows, items, mediaUrl } = pictures;
  const cards = useMemo(() => {
    if (!room) return [];
    const wide = (room.width + GAP) / columns - GAP;
    // A picture is asked for at the card size nearest to how it is drawn here.
    const near = Math.abs(wide - CARD_WIDTH.large) < Math.abs(wide - CARD_WIDTH.medium);
    const at: CardSize = near ? "large" : "medium";
    const srcs = rows.map(([id, w, h]) => {
      const item = items.get(id);
      return item && w > 0 && h > 0 ? mediaUrl(item, "card", at) : undefined;
    });
    const found = startPlaces(
      rows,
      {
        columns,
        gap: GAP,
        width: room.grid,
        plain: { height: plainHeight(size, false), text: noteHeightOf(size, false) },
      },
      room,
      (i) => srcs[i] !== undefined,
    );
    return rows.flatMap(([id, , , color], i) => {
      const place = found[i];
      const src = srcs[i];
      return place && src ? [{ id, src, color: cssColor(color), place }] : [];
    });
  }, [room, rows, items, mediaUrl, columns, size]);
  const seen = useMemo(() => cards.filter((c) => c.place.y < (room?.height ?? 0)), [cards, room]);

  useImperativeHandle(
    places,
    () => () => {
      const at = box.current?.getBoundingClientRect();
      const out = new Map<ItemID, Rect>();
      if (!at) return out;
      for (const { id, place } of cards) {
        const { x, y, w, h } = place;
        out.set(id, { x: at.x + x, y: at.y + y, w, h });
      }
      // One still rising is where it is drawn.
      for (const [i, el] of [...(box.current?.children ?? [])].entries()) {
        const { x, y, width: w, height: h } = el.getBoundingClientRect();
        const card = seen[i];
        if (card) out.set(card.id, { x, y, w, h });
      }
      return out;
    },
    [cards, seen],
  );

  const [up, setUp] = useState(false);
  const waiting = !up && seen.length > 0;
  useEffect(() => {
    if (!waiting) return;
    let live = true;
    const images = [...(box.current?.querySelectorAll("img") ?? [])];
    const late = new Promise((done) => setTimeout(done, PATIENCE));
    void Promise.race([Promise.allSettled(images.map((img) => img.decode())), late]).then(() => {
      if (live) setUp(true);
    });
    return () => {
      live = false;
    };
  }, [waiting]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the pictures come up.
  useLayoutEffect(() => {
    const el = box.current;
    if (!up || !el) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120 }); // --sq-dur-reduced
      return;
    }
    const { easing, duration } = springEasing(RISE);
    for (const [i, { place }] of seen.entries()) {
      const down = `translate(${place.x}px, ${place.y + el.clientHeight}px)`;
      el.children[i]?.animate([{ transform: down }, {}], {
        easing,
        duration,
        // The columns start a breath apart.
        delay: ((place.column * 3) % 5) * 22,
        fill: "backwards",
      });
    }
  }, [up]);

  return (
    // The button says what this does; a press on the pictures under it does the same.
    <div
      ref={box}
      className="sq-shell-start-band"
      aria-hidden="true"
      inert={inert}
      data-up={up ? "" : undefined}
      data-settling={waiting ? "" : undefined}
      onClick={onPress}
    >
      {seen.map(({ id, src, color, place }) => (
        <div key={id} className="sq-shell-start-picture" style={placed(place, color)}>
          <img src={src} alt="" decoding="async" draggable={false} />
        </div>
      ))}
    </div>
  );
}

const placed = (r: StartPlace, backgroundColor: string): CSSProperties => ({
  width: r.w,
  height: r.h,
  transform: `translate(${r.x}px, ${r.y}px)`,
  backgroundColor,
});
