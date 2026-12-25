// What stands around the save while the Inbox is sorted: how many are left and the way on and back,
// what the last step did with its Undo, and Done along the top; the bar under the save; and, when
// the Inbox has run out, what is left of it. The save itself is the stage's (StageLayer.tsx) and
// the places it goes are the rail's rows (Rail.tsx).
import type { Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { tileOf } from "@squurl/data";
import { Button, Glass, Icon, IconButton, Kbd, Tooltip } from "@squurl/ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  type CSSProperties,
  type ReactElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { roomOn } from "../grid/tile.ts";
import { onResize } from "../resize.ts";
import { cardWordsOf } from "../shell/cardWords.tsx";
import { focusIsFree } from "../shell/focus.ts";
import type { MediaOf } from "../shell/media.ts";
import { pageTile, pageWidthAt } from "../shell/pageTile.tsx";
import { EmptyState, LoadingState } from "../shell/States.tsx";
import { MORE_WIDTH, ROW_HEIGHT, rowsOf } from "./rows.ts";
import { SortBar } from "./SortBar.tsx";
import { endWords, type SortSession, type SortView, type SortWindow } from "./session.ts";
import { SORT_LABEL } from "./words.ts";

export interface SortPageProps {
  session: SortSession;
  view: SortView;
  client: CoreClient;
  collections: SortWindow["collections"];
  mediaOf: MediaOf;
  /** Leaves Sort for a few old saves: what an Inbox that is empty offers, where there are any. */
  onRediscover: (() => void) | undefined;
  /** What the Inspector takes at the right while it shows: the bar stays under the save. */
  right: number;
}

/** A held Return's repeats, and the second click of a double click, are not more presses. */
const once = (act: () => void) => ({
  onClick: (e: { detail: number }) => e.detail <= 1 && act(),
  onKeyDown: (e: { key: string; repeat: boolean; preventDefault(): void }) => {
    if (e.key === "Enter" && e.repeat) e.preventDefault();
  },
});

export function SortPage(p: SortPageProps): ReactElement {
  const { session, view } = p;
  const waiting = !view.current && !view.finished;
  return (
    <section
      className="sq-sort"
      aria-label={SORT_LABEL}
      style={{ "--sq-sort-right": `${p.right}px` } as CSSProperties}
    >
      <div className="sq-sort-ground" />
      <header className="sq-sort-top">
        {view.finished ? null : (
          <Glass className="sq-sort-count" role="group" aria-label="Items">
            <Tooltip content="Back" keys={["K"]}>
              <IconButton
                label="Back"
                size={28}
                tone="on-glass"
                aria-disabled={!view.canGoBack || undefined}
                {...once(() => session.back())}
              >
                <Icon icon={ChevronLeft} />
              </IconButton>
            </Tooltip>
            <span className="sq-sort-left">{view.leftText}</span>
            <Tooltip content="Next" keys={["J"]}>
              <IconButton
                label="Next"
                size={28}
                tone="on-glass"
                // Quick clicks pass over as many: each is a press of its own.
                onClick={() => session.pass()}
              >
                <Icon icon={ChevronRight} />
              </IconButton>
            </Tooltip>
          </Glass>
        )}
        <div className="sq-sort-last">
          {view.last ? (
            <>
              <span className="sq-sort-last-words">{view.last}</span>
              <Button
                variant="quiet"
                size="sm"
                aria-keyshortcuts="Meta+Z"
                // The step before takes this one's place here, with its own Undo.
                {...once(() => session.undo())}
              >
                Undo
                <Kbd variant="key" aria-hidden="true">
                  ⌘Z
                </Kbd>
              </Button>
            </>
          ) : null}
        </div>
        <Tooltip content="Back to the Inbox" keys={["Esc"]}>
          <Button variant="glass" {...once(() => session.leave())}>
            Done
          </Button>
        </Tooltip>
      </header>
      {view.finished ? <End {...p} /> : null}
      {waiting ? <LoadingState /> : null}
      {view.current ? <SortBar {...p} current={view.current} /> : null}
    </section>
  );
}

/** The Inbox has run out: empty, or down to what was passed over, shown together. */
function End({ session, view, client, mediaOf, onRediscover }: SortPageProps): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  // The stage had the focus, and has gone.
  useEffect(() => {
    if (focusIsFree(".sq-morph")) box.current?.focus();
  }, []);
  const { passed } = view;
  const left = view.left ?? passed.length;
  return (
    <div ref={box} className="sq-sort-end" tabIndex={-1}>
      {passed.length === 0 ? (
        <EmptyState view="inbox" onRediscover={onRediscover} />
      ) : (
        <div className="sq-shell-state" role="status">
          <Passed ids={passed} client={client} mediaOf={mediaOf} />
          <h2 className="sq-shell-state-title">{endWords(left)}</h2>
          <p className="sq-shell-state-text">
            {passed.length === 1
              ? "You passed over it this time. It can wait."
              : "You passed over them this time. They can wait."}
          </p>
          <Button variant="neutral" size="sm" {...once(() => session.again())}>
            Sort the Rest
          </Button>
        </div>
      )}
    </div>
  );
}

/** More than fit in two rows at any width of the window. */
const ASKED = 60;

/** The saves passed over, together: two rows at most, and how many more there are. */
function Passed({
  ids,
  client,
  mediaOf,
}: {
  ids: readonly ItemID[];
  client: CoreClient;
  mediaOf: MediaOf;
}): ReactElement {
  const [items, setItems] = useState<readonly Item[]>([]);
  const asked = ids.slice(0, ASKED).join(" ");
  useEffect(() => {
    let live = true;
    const wanted = asked.split(" ") as ItemID[];
    client.call("items.get", { ids: wanted }).then(
      (r) => {
        const by = new Map(r.items.map((i) => [i.id, i]));
        if (live) setItems(wanted.flatMap((id) => by.get(id) ?? []));
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [client, asked]);

  const row = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    // The page's size, not the rows' own: how many there are changes that.
    return onResize([el.closest(".sq-sort-end")], () => setRoom(el.clientWidth));
  }, []);
  const cards = items.map((item) => {
    const src = mediaOf(item, "card");
    const words = cardWordsOf(item, "small", false);
    const plain = !src || words?.always === true || !(item.width > 0 && item.height > 0);
    // A very wide or very tall one is cropped, so it never takes the row.
    const ratio = plain ? 4 / 3 : Math.min(2.2, Math.max(0.6, item.width / item.height));
    const page = pageTile(plain ? undefined : item, ROW_HEIGHT);
    const w = page.page
      ? pageWidthAt(ROW_HEIGHT, item.width, item.height)
      : Math.round(ROW_HEIGHT * ratio);
    return { item, src, words, plain, page, w };
  });
  // One that is gone since is no more than the rest: `ids` says how many there are.
  const count = ids.length > ASKED ? ids.length : cards.length;
  const { rows, more } = rowsOf(
    cards.map((c) => c.w),
    count,
    room,
  );
  const starts = rows.map((_, i) => rows.slice(0, i).reduce((sum, r) => sum + r.length, 0));
  return (
    <div ref={row} className="sq-sort-passed" aria-hidden="true">
      {rows.map((widths, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the rows are places, not things.
        <div key={i} className="sq-sort-row" style={{ height: ROW_HEIGHT }}>
          {cards
            .slice(starts[i], (starts[i] ?? 0) + widths.length)
            .map(({ item, src, words, plain, page, w }) => (
              <div
                key={item.id}
                className="sq-sort-card sq-page-tile"
                data-plain={plain || undefined}
                {...page.at}
                style={{
                  ...page.style,
                  width: w,
                  backgroundColor: plain || page.page ? undefined : tileOf(item.color),
                }}
              >
                {plain ? (
                  <div className="sq-grid-words">{words?.render(w, ROW_HEIGHT, false)}</div>
                ) : (
                  <img
                    src={src}
                    alt=""
                    draggable={false}
                    style={page.page ? { backgroundColor: tileOf(item.color) } : roomOn(item.color)}
                  />
                )}
                {page.foot}
              </div>
            ))}
          {i === rows.length - 1 && more > 0 ? (
            <div className="sq-sort-more" style={{ width: MORE_WIDTH }}>
              {more.toLocaleString("en-US")} more
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}
