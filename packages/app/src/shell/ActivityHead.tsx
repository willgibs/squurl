// The page of one line of Activity: its words at the head of the items it speaks of, the way back to
// Activity before them as a collection inside another has its own, and under them whose it was, when,
// and where the items are that do not show any more.
//
// Its Undo is Activity's own, of all of it, on the shell's undo log, so Cmd+Z takes it back. Whether it
// is undone is read from the history; nothing shows as undone before the core confirms.
import type { UndoTarget } from "@squurl/api/types";
import { type CoreClient, newBatchId } from "@squurl/core-client";
import type { ActivityChange, ChangeCondition } from "@squurl/data";
import { Button, dayAndTime } from "@squurl/ui";
import {
  type ReactElement,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { onResize } from "../resize.ts";
import { undoRefused } from "./agentDid.ts";
import { useActivity } from "./agentStores.ts";
import { HeadName } from "./HeadName.tsx";
import { useGridScroll } from "./headScroll.ts";
import { onlyFirstReturn } from "./keys.ts";
import { agentName } from "./messages.ts";
import { itemsShown } from "./partWords.ts";
import { Message } from "./States.tsx";
import type { ViewId } from "./views.ts";
import { elsewhere, type Whereabouts, whereabouts } from "./whereabouts.ts";

/** Between the head's foot and the first cards. */
const HEAD_GAP = 22;
/** Changes come one after another: the places are counted once they rest, ms. */
const RECOUNT_AFTER = 250;

/** What the page of a line does, and with whose library. */
export interface ChangePage {
  client: CoreClient;
  /** Back to Activity, at the line. */
  onBack(row: string): void;
  onUndone(back: UndoTarget): void;
  notice(text: string): void;
  now?: (() => number) | undefined;
  timeZone?: string | undefined;
}

export interface ActivityHeadProps {
  c: ChangeCondition;
  page: ChangePage;
  view: ViewId;
  /** The items the grid shows, once it knows. */
  total: number | null;
  /** Words, chips or kinds narrow the page further: `total` is what was found. */
  narrowed: boolean;
  /** The grid's area, whose scroller the head moves with. */
  area: RefObject<HTMLElement | null>;
  /** The grid's top inset the head needs, before paint. */
  onRoom(px: number): void;
}

export function ActivityHead(p: ActivityHeadProps): ReactElement {
  const { c, page, onRoom } = p;
  const { client, onBack, onUndone, notice } = page;
  const head = useRef<HTMLElement>(null);
  useGridScroll(head, p.area);
  useLayoutEffect(() => {
    const el = head.current;
    if (!el) return;
    return onResize([el], () => onRoom(el.offsetTop + el.offsetHeight + HEAD_GAP));
  }, [onRoom]);

  const [at, setAt] = useState<Whereabouts | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let live = true;
    const count = () =>
      void whereabouts(client, c).then(
        (found) => live && setAt(found),
        () => {},
      );
    count();
    const off = client.subscribe((e) => {
      if (e.event !== "changes") return;
      clearTimeout(timer);
      timer = setTimeout(count, RECOUNT_AFTER);
    });
    return () => {
      live = false;
      clearTimeout(timer);
      off();
    };
  }, [client, c]);

  const { store, snap } = useActivity(client, true);
  const change = snap?.sessions.flatMap((s) => s.changes).find((x) => x.id === c.row);
  const { undone, undo, pending } = useUndoOf(c, change, store);

  const total = useRef<number | null>(null);
  if (p.total !== null) total.current = p.total;
  const all = at ? Object.values(at).reduce((n, x) => n + x, 0) : 0;
  const count =
    total.current === null
      ? null
      : p.narrowed
        ? `${itemsShown(total.current)} found`
        : itemsShown(total.current);
  const facts = [
    ...(c.clientName === null ? ["You"] : [agentName(c.clientName)]),
    dayAndTime(c.at, page.now?.() ?? Date.now(), page.timeZone),
    ...(count && (all > 0 || p.narrowed) ? [count] : []),
    ...(at ? elsewhere(at, p.view, c.items) : []),
  ];
  return (
    <header ref={head} className="sq-shell-head">
      <HeadName
        up={{
          name: "Activity",
          way: (words) => (
            <button
              type="button"
              className="sq-unbutton"
              tabIndex={0}
              onClick={() => onBack(c.row)}
            >
              {words}
            </button>
          ),
        }}
      >
        {c.words}
      </HeadName>
      <div className="sq-shell-head-facts">
        <span>{facts.join(" · ")}</span>
        {undone ? (
          <span className="sq-activity-tag">Undone</span>
        ) : c.undo && store ? (
          <Button
            variant="neutral"
            size="sm"
            className="sq-shell-head-act"
            aria-label={pending ? undefined : `Undo: ${c.words}`}
            aria-disabled={pending || undefined}
            aria-busy={pending || undefined}
            onKeyDown={onlyFirstReturn}
            onClick={(e) => {
              // One undo per click, also on a double click.
              if (e.detail > 1) return;
              void undo().then(({ back, refused }) => {
                if (back) onUndone(back);
                if (refused !== undefined) notice(undoRefused(refused));
              });
            }}
          >
            {pending ? "Undoing…" : "Undo"}
          </Button>
        ) : null}
      </div>
    </header>
  );
}

/** The line's page with nothing on it: its head says where the items went. */
export function NoneLeft({ onBack }: { onBack(): void }): ReactElement {
  return (
    <Message
      title="No items left here"
      role="status"
      action={
        <Button variant="neutral" size="sm" onClick={onBack}>
          Back to Activity
        </Button>
      }
    >
      They were moved or deleted since.
    </Message>
  );
}

/** Takes the whole line back, once; a line of many acts is taken back in one batch. */
function useUndoOf(
  c: ChangeCondition,
  change: ActivityChange | undefined,
  store: ReturnType<typeof useActivity>["store"],
) {
  const [here, setHere] = useState(false);
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const undo = async (): Promise<{ back?: UndoTarget; refused?: unknown }> => {
    if (!store || sending.current) return {};
    sending.current = true;
    setPending(true);
    // One batch takes all of it back, also where a later act of the line was refused.
    let back: UndoTarget | undefined;
    try {
      const batchId = newBatchId();
      // Where the history that was read holds the line, its store knows the acts it stands for.
      const ids = change ? [c.row] : (c.activityIds ?? [c.row]);
      const targets: UndoTarget[] = c.batchId
        ? [{ kind: "batch", id: c.batchId }]
        : ids.map((id) => ({ kind: "activity", id }));
      for (const target of targets) back = (await store.undo(target, batchId)) ?? back;
      setHere(true);
      return back ? { back } : {};
    } catch (refused) {
      return { ...(back ? { back } : {}), refused };
    } finally {
      sending.current = false;
      setPending(false);
    }
  };
  return { undone: change ? change.undone !== undefined : here, undo, pending };
}
