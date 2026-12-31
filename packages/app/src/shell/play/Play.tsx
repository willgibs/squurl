// Play: a collection, a search or the whole library fills the window, one picture after another. The
// first flies up from its card and the last one back to its own. Nothing else is there but a small bar
// while the pointer moves. It is a page over the window's, which holds the keys while it lasts.
import type { Item, ItemID } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { Glass, Icon, IconButton, modalOpen, SegmentedControl, Tooltip } from "@squurl/ui";
import { ChevronLeft, ChevronRight, Pause, Play as PlayIcon, Shuffle, X } from "lucide-react";
import {
  type ReactElement,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { stillMotion } from "../../collections/stillMotion.ts";
import type { PictureRect } from "../../grid/layout.ts";
import type { MorphHost } from "../../grid/morph.ts";
import { backFromLayer, TabRound } from "../../grid/TabRound.tsx";
import type { HostServices } from "../../host.ts";
import { PREFERENCES, usePreference } from "../../preferences.ts";
import { useAwake } from "../awake.ts";
import { useEvent } from "../hooks.ts";
import { isMeta, take } from "../keys.ts";
import { spokenLabel } from "../labels.ts";
import type { MediaOf } from "../media.ts";
import { type CardSize, type Pace, PLAY_PACES } from "../views.ts";
import type { Size } from "../zoom.ts";
import type { Change } from "./change.ts";
import { changeOf } from "./clock.ts";
import { Order } from "./order.ts";
import { isWords, type Phase, STILL_CHANGE_MS, Thing } from "./Thing.tsx";

/** By hand it goes on sooner than by itself. */
const HAND_MS = 800;
/** So many records are read ahead at once. */
const AHEAD = 12;
/** P by its place: with Option, what it types is another letter. */
const P = 80;
const PACE_LABELS: Record<Pace, string> = { slow: "Slow", calm: "Calm", brisk: "Brisk" };
const STEPS: Record<string, 1 | -1 | undefined> = {
  ArrowRight: 1,
  ArrowDown: 1,
  PageDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
  PageUp: -1,
};

export interface PlayProps {
  client: CoreClient;
  /** Everything there is to play, in the grid's order. Read once, as it begins. */
  ids(): readonly ItemID[];
  /** Where it begins; absent, with the first. */
  start: ItemID | undefined;
  /** A record the grid has. */
  recordOf(id: ItemID): Item | undefined;
  /** The cards; null while they are out of sight, and then nothing flies. */
  cards(): MorphHost<ItemID> | null;
  mediaOf: MediaOf;
  size: CardSize;
  /** What is played: the collection's name, or the search. */
  name: string;
  hideWindowButtons: HostServices["hideWindowButtons"];
  /** Keeps the display on, as for a board. */
  presentingBoard: HostServices["presentingBoard"];
  /** It is over, and `id` was the last to stand. */
  onEnd(id: ItemID | null): void;
}

interface Live {
  key: number;
  item: Item;
  phase: Phase;
  change: Change | null;
  card: PictureRect | null;
}

const viewNow = (): Size => ({ w: window.innerWidth, h: window.innerHeight });

/** Something of it can be looked at. What has a picture only by its address says so as it fails. */
function shows(item: Item, mediaOf: MediaOf): boolean {
  if (item.trashedAt) return false;
  if (isWords(item)) return true;
  if (item.kind === "file" && item.color === undefined && item.pageCount === undefined)
    return false;
  return (mediaOf(item, "focus") ?? mediaOf(item, "card")) !== undefined;
}

export function Play(p: PlayProps): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const [pace, setPace] = usePreference(PREFERENCES.playPace);
  const [shuffled, setShuffled] = usePreference(PREFERENCES.playShuffled);
  const [order] = useState(() => new Order(p.ids(), p.start, shuffled));
  const [things, setThings] = useState<readonly Live[]>([]);
  const [paused, setPaused] = useState(false);
  const [ending, setEnding] = useState(false);
  const [still, setStill] = useState(stillMotion);
  const [view, setView] = useState(viewNow);
  const [seen, setSeen] = useState(() => !document.hidden);
  /** What a step by hand came to, for whoever cannot see it; what comes by itself is not said. */
  const [said, setSaid] = useState("");
  const { awake, wake, moved } = useAwake({
    box,
    bar: ".sq-play-bar",
    hideWindowButtons: p.hideWindowButtons,
  });

  // Somebody looks and touches nothing: the display stays on, until it is paused or over.
  const { presentingBoard } = p;
  useEffect(() => {
    if (paused) return;
    presentingBoard?.(true);
    return () => presentingBoard?.(false);
  }, [presentingBoard, paused]);

  useEffect(() => {
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const onMotion = () => setStill(stillMotion());
    const onSize = () => setView(viewNow());
    const onSeen = () => setSeen(!document.hidden);
    motion.addEventListener("change", onMotion);
    window.addEventListener("resize", onSize);
    document.addEventListener("visibilitychange", onSeen);
    return () => {
      motion.removeEventListener("change", onMotion);
      window.removeEventListener("resize", onSize);
      document.removeEventListener("visibilitychange", onSeen);
    };
  }, []);

  // ------------------------------------------------------------ what comes next

  // These hold what is so at once: pictures get ready, clocks run out and keys come between renders.
  const live = useRef<readonly Live[]>([]);
  const put = useCallback((next: readonly Live[]) => {
    live.current = next;
    setThings(next);
  }, []);
  const keys = useRef(0);
  const records = useRef(new Map<ItemID, Item>());
  /** The one that comes is ready. */
  const isReady = useRef(false);
  /** It is waited for: the time of the one that stands is over, or somebody pressed a key. */
  const wanted = useRef<"time" | "hand" | null>(null);
  /** How far on from the one that stands is looked, and whether a key asked for just that. */
  const aim = useRef({ by: 1, byHand: false });
  /** The latest look, and whether it is still looking. */
  const looks = useRef(0);
  const isLooking = useRef(false);
  const over = useRef(false);

  const { client, recordOf, mediaOf } = p;
  const recordAt = useEvent(async (by: number): Promise<Item | null> => {
    const dir = by < 0 ? -1 : 1;
    const id = order.peek(by);
    if (id === undefined) return null;
    const known = recordOf(id) ?? records.current.get(id);
    if (known) return known;
    const ids = new Set<ItemID>([id]);
    for (let i = 1; i < AHEAD; i++) {
      const next = order.peek(by + i * dir);
      if (next !== undefined) ids.add(next);
    }
    const answer = await client.call("items.get", { ids: [...ids] });
    records.current = new Map(answer.items.map((item) => [item.id, item]));
    return records.current.get(id) ?? null;
  });

  const standing = () => live.current.find((t) => t.phase === "stands");
  const coming = () => live.current.find((t) => t.phase === "comes");

  /** The first `by` places on that can be seen, or none: what cannot is left out on the way. */
  const firstFrom = useEvent(async (by: number, goesOn: () => boolean): Promise<Item | null> => {
    for (;;) {
      const id = order.peek(by);
      // Round again to the one that stands: it is the only one.
      if (id === undefined || (by !== 0 && id === order.current)) return null;
      // A core that does not answer has the one that stands go on standing.
      const item = await recordAt(by).catch(() => undefined);
      if (item === undefined || !goesOn()) return null;
      if (item && shows(item, mediaOf)) return item;
      order.leaveOut(id);
    }
  });
  /** Has the one that stands `by` places on made ready. */
  const look = useEvent(async (by: number, byHand?: boolean) => {
    const mine = ++looks.current;
    aim.current = { by, byHand: byHand === true };
    isReady.current = false;
    isLooking.current = true;
    put(live.current.filter((t) => t.phase !== "comes"));
    const found = await firstFrom(by, () => mine === looks.current && !over.current);
    if (mine !== looks.current || over.current) return;
    isLooking.current = false;
    if (found)
      put([
        ...live.current,
        { key: ++keys.current, item: found, phase: "comes", change: null, card: null },
      ]);
  });

  const goOn = useEvent(() => {
    const next = coming();
    if (!next || !isReady.current || !wanted.current || over.current) return;
    const byHand = wanted.current === "hand";
    // Paused after its time was over, it waits: the one that stands says so again as it goes on.
    if (paused && !byHand) return;
    wanted.current = null;
    isReady.current = false;
    order.goTo(next.item.id);
    const change: Change = {
      ms: still ? STILL_CHANGE_MS : byHand ? HAND_MS : changeOf(pace),
      view,
      still,
    };
    if (byHand) setSaid(spokenLabel(next.item));
    put(
      live.current.map((t) =>
        t === next
          ? { ...t, phase: "stands", change }
          : t.phase === "stands"
            ? { ...t, phase: "leaves", change }
            : t,
      ),
    );
  });

  const begin = useEvent(async () => {
    const item = await firstFrom(0, () => !over.current);
    if (over.current) return;
    if (!item) return p.onEnd(null);
    const host = isWords(item) ? null : p.cards();
    const card = host?.sourceRect(item.id) ?? null;
    const inSight = card && card.y < view.h && card.y + card.h > 0 ? card : null;
    host?.setHidden(inSight ? item.id : null);
    put([{ key: ++keys.current, item, phase: "stands", change: null, card: inSight }]);
    void look(1);
  });
  /** The cards are all as they were. */
  const letGo = useEvent(() => {
    p.cards()?.setHidden(null);
    unpin.current?.();
    unpin.current = undefined;
  });
  useEffect(() => {
    void begin();
    return () => {
      over.current = true;
      // The grid draws at once what is asked of it, which it cannot while the page is being changed.
      queueMicrotask(letGo);
    };
  }, [begin, letGo]);

  const onReady = (t: Live) => {
    if (t.key !== coming()?.key) return;
    isReady.current = true;
    goOn();
  };
  const onFailed = (t: Live) => {
    order.leaveOut(t.item.id);
    // The one after it, or before, has its place now.
    if (t.key === coming()?.key) void look(aim.current.by, aim.current.byHand);
    else if (t.phase === "stands") void begin();
  };
  const onDone = (t: Live) => {
    if (t.phase !== "stands") return;
    wanted.current ??= "time";
    goOn();
  };

  const step = (dir: 1 | -1) => {
    if (over.current || !standing()) return;
    wanted.current = "hand";
    const { by, byHand } = aim.current;
    const isThatWay = by * dir > 0 && (isLooking.current || coming() !== undefined);
    if (!isThatWay) void look(dir, true);
    else if (isReady.current) goOn();
    // Pressed again before it came, it goes one further.
    else if (byHand) void look(by + dir, true);
    else aim.current = { by, byHand: true };
  };

  const onGone = (t: Live) => {
    if (t.phase === "home") {
      letGo();
      p.onEnd(t.item.id);
      return;
    }
    put(live.current.filter((one) => one.key !== t.key));
    // Only now, so that no more than two pictures are held at a time.
    if (t.phase === "leaves" && !coming() && !isLooking.current && !over.current) void look(1);
  };

  // --------------------------------------------------------------------- the end

  const unpin = useRef<(() => void) | undefined>(undefined);
  const end = () => {
    if (over.current) return;
    over.current = true;
    const last = standing();
    if (!last) return p.onEnd(null);
    const { id } = last.item;
    const cards = p.cards();
    cards?.setHidden(null);
    cards?.reveal(id);
    const host = isWords(last.item) ? null : cards;
    const card = host?.sourceRect(id, true) ?? null;
    if (card) {
      unpin.current = host?.pin(id);
      host?.setHidden(id);
    }
    setEnding(true);
    put(
      live.current.flatMap((t): Live[] =>
        t === last ? [{ ...t, phase: "home", card }] : t.phase === "comes" ? [] : [t],
      ),
    );
  };

  useLayoutEffect(() => box.current?.focus({ preventScroll: true }), []);
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.defaultPrevented || modalOpen("consent")) return;
    if (e.key === "Tab") {
      wake();
      return;
    }
    if (isMeta(e)) {
      const ends = e.altKey && !e.shiftKey && e.keyCode === P;
      if (ends) end();
      // Select All would take the page's words. The rest is the Mac's own.
      if (ends || (e.key === "a" && !e.altKey)) take(e);
      return;
    }
    if (e.key === "Escape") {
      take(e);
      end();
      return;
    }
    // The bar's own buttons are pressed with these, and the pace is chosen with the arrows.
    const on = e.target instanceof Element ? e.target.closest("button") : null;
    if (on && (e.key === " " || e.key === "Enter")) return;
    if (on?.closest(".sq-segmented") && e.key.startsWith("Arrow")) return;
    take(e);
    if (e.repeat) return;
    const dir = STEPS[e.key];
    if (dir) step(dir);
    else if (e.key === " ") setPaused(!paused);
  });
  useEffect(() => {
    const key = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);

  const shuffle = () => {
    setShuffled(!shuffled);
    order.shuffle(!shuffled);
    void look(1);
  };

  const button = (label: string, keys: string[], icon: typeof X, act: () => void) => (
    <Tooltip content={label} keys={keys}>
      <IconButton label={label} tone="on-glass" onClick={act}>
        <Icon icon={icon} />
      </IconButton>
    </Tooltip>
  );
  return (
    <div
      ref={box}
      className="sq-play"
      // The window behind it is locked, as under Settings: no key, paste or drop acts on it.
      data-sq-modal=""
      role="dialog"
      aria-modal="true"
      aria-label={`Playing ${p.name}`}
      aria-description="Space pauses, the arrow keys go back and on, Escape stops"
      tabIndex={-1}
      onKeyDown={backFromLayer}
      data-awake={ending ? undefined : (awake ?? undefined)}
      onContextMenu={(e) => e.preventDefault()}
      onPointerMove={moved}
      onClick={(e) => {
        if (!(e.target as Element).closest(".sq-play-bar")) step(1);
      }}
    >
      <p className="sq-visually-hidden" role="status">
        {said}
      </p>
      {things.map((t) => (
        <Thing
          key={t.key}
          item={t.item}
          phase={t.phase}
          change={t.change}
          card={t.card}
          ending={ending}
          pace={pace}
          running={seen && !paused && !ending}
          still={still}
          view={view}
          mediaOf={mediaOf}
          size={p.size}
          onReady={() => onReady(t)}
          onFailed={() => onFailed(t)}
          onDone={() => onDone(t)}
          onGone={() => onGone(t)}
        />
      ))}
      <TabRound box={box} on>
        <Glass className="sq-play-bar" role="group" aria-label="Playing">
          {button("Previous", ["←"], ChevronLeft, () => step(-1))}
          {button(paused ? "Play" : "Pause", ["Space"], paused ? PlayIcon : Pause, () =>
            setPaused(!paused),
          )}
          {button("Next", ["→"], ChevronRight, () => step(1))}
          <span className="sq-divider-v" aria-hidden="true" />
          <SegmentedControl
            label="Pace"
            options={PLAY_PACES.map((value) => ({ value, label: PACE_LABELS[value] }))}
            value={pace}
            onValueChange={(next) => setPace(next as Pace)}
          />
          <span className="sq-divider-v" aria-hidden="true" />
          <Tooltip content="Shuffle">
            <IconButton
              label="Shuffle"
              tone="on-glass"
              className="sq-play-shuffle"
              aria-pressed={shuffled}
              onClick={shuffle}
            >
              <Icon icon={Shuffle} />
            </IconButton>
          </Tooltip>
          {button("Stop Playing", ["Esc"], X, end)}
        </Glass>
      </TabRound>
    </div>
  );
}
