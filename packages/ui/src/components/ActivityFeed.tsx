import { dateLocale } from "@squurl/api/date-locale";
import { History, Terminal, Undo2, UserRound } from "lucide-react";
import {
  type CSSProperties,
  type ReactElement,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { DrawnSession } from "./activityRows.ts";
import { type BroughtIn, broughtInWords, changeWords, WORDS } from "./activityWords.ts";
import { Button } from "./Button.tsx";
import { SegmentedControl } from "./SegmentedControl.tsx";
import { cleanUntrustedText, tileLetter } from "./untrusted.ts";
import { useRowsInView } from "./useRowsInView.ts";
import { dayAndTime, shortDate, timeOfDay } from "./when.ts";

// What agents did (board R8-6): the last session on the Agents page (option A) and the Activity page
// behind "All Activity" (option B). Sessions sit under a small app tile with a header (app, when,
// count) and "Undo Session"; a change shows "Undo" only while its row is hovered or holds keyboard
// focus. An undone session stays, marked "Undone", and its rows say "Undone by you" (or "Undone"
// when the app undid the change itself). A history that could not be read shows one panel in place
// of the list (board R13-2, A), never "Nothing yet", which would be false.
// Folders that were brought in are one row and one Undo, whoever brought them: the head has it, always
// in sight, since there is no smaller piece to choose. The person's own stand under "You".
// A read is a row without Undo ("Reading changes nothing"); a session of reads only says "read
// only" and has no "Undo Session"; elsewhere a session counts its changes only. The host passes the
// sentence on how long activity is kept (the number is the contract's). Times follow the person's
// locale and hour cycle. UNDRAWN: "Undoing…" while an undo is on its way.

/** One change, as the feed shows it. */
export interface ActivityChangeView {
  id: string;
  command: string;
  /** The core's words, built from names other programs chose: untrusted. */
  summary?: string | undefined;
  at: string;
  /** Undone by the person, or by the app or a tool itself. */
  undone?: "you" | "app" | undefined;
  /** Who undid it when another client did, by the name it had then (untrusted). */
  undoneByName?: string | undefined;
  /** When it was undone, given with the stamp of who did (absent before contract 0.16.0). */
  undoneAt?: string | undefined;
  /** An app's own undo: what it reversed (board R13-2 A). It has no Undo of its own. */
  undid?: { command?: string | undefined; summary?: string | undefined } | undefined;
  /** A read: it changed nothing, so it has no Undo. */
  read?: { calls: number; items: number } | undefined;
  /** How many items it changed; without them, or where they can no longer be found, no button. */
  items?: number | undefined;
  /** It was recorded in several activities, and is undone by its session alone. */
  whole?: { items: number } | undefined;
  /** Some of it is undone, and the rest is not. */
  partlyUndone?: boolean | undefined;
}

/** One session (a batch) of one app, newest change first. */
export interface ActivitySessionView {
  batchId: string;
  clientId: string;
  /** Untrusted. */
  clientName: string;
  /** app: the person's own. */
  clientKind: "agent" | "cli" | "app";
  startedAt: string;
  changes: readonly ActivityChangeView[];
  /** Its app's pairing time, while another app's name reads the same: the header adds the date. */
  pairedAt?: string | undefined;
}

export type ActivityUndo = { kind: "activity"; id: string } | { kind: "batch"; id: string };

export interface ActivityFeedProps {
  sessions: readonly ActivitySessionView[];
  /** Undos on their way, as `activity:<id>` or `batch:<id>`: shown as pending, nothing undone yet. */
  undoing: ReadonlySet<string>;
  onUndo: (target: ActivityUndo) => void;
  /**
   * Opens the items a line speaks of, with its words: the line is a button then, where it speaks of
   * any.
   */
  onOpen?:
    | ((change: ActivityChangeView, of: ActivitySessionView, words: string) => void)
    | undefined;
  /** The line to start at, once it is there: the way back from its items. */
  start?: string | null | undefined;
  /** What folders were brought in, by the batch, where that is known. */
  brought?: ReadonlyMap<string, BroughtIn> | undefined;
  /** error: the history could not be read; a panel with Try again, never "Nothing yet". */
  status?: "loading" | "ready" | "error" | undefined;
  /** Try again on that panel: reads the history again; while that read is on its way, it waits. */
  onRetry?: (() => Promise<void> | undefined) | undefined;
  /** Clock and time zone (stories pin both). */
  now?: number | undefined;
  timeZone?: string | undefined;
  /** Locale for times (default: the person's own; tests pin one). */
  locale?: string | undefined;
  /** "Kept on this Mac for … days.", from the host: under the list and in the empty state. */
  kept?: string | undefined;
}

const time = (iso: string, timeZone?: string, locale?: string) =>
  timeOfDay(Date.parse(iso), timeZone, locale);

/**
 * An app's own undo in words (board R13-2 A): "Undid “<the change>”", the change as the undo
 * recorded it (cleaned and cut as `changeWords` cuts a summary), else its command's words, else
 * "Undid a change". The core's own sentence for an undo is not shown: it would hide the change.
 */
export function undidWords(undid: NonNullable<ActivityChangeView["undid"]>): string {
  const said = undid.summary ? cleanUntrustedText(undid.summary, 120) : "";
  const what = said || (undid.command ? WORDS[undid.command] : undefined);
  return what ? `Undid “${what}”` : "Undid a change";
}

/**
 * Who undid a change and when (board R13-2 A), as the words before the name, the name (untrusted,
 * null when none is shown) and the words after it: "Undone by you at 9:50 PM", "Undone by Cursor
 * at 2:09 PM". Without a stamp, the built "Undone by you" or "Undone"; without a time, no " at …".
 */
export function undoneWords(
  c: Pick<ActivityChangeView, "undone" | "undoneByName" | "undoneAt">,
  timeZone?: string,
  locale?: string,
): [string, string | null, string] {
  const at = c.undoneAt ? ` at ${time(c.undoneAt, timeZone, locale)}` : "";
  if (c.undone === "you") return [`Undone by you${at}`, null, ""];
  if (c.undoneByName !== undefined) return ["Undone by ", shown(c.undoneByName), at];
  return ["Undone", null, ""];
}

/**
 * "Today, 9:38 PM · 3 changes", "Tuesday, 2:05 PM · read only", "Nov 2, 9:12 AM · 2 changes" (in
 * the person's locale): a session counts its changes, never its reads, and says no number of folders
 * that were brought in, which are all there is of it. While its app's name reads the same as
 * another's, the pairing date follows: "· paired Nov 12" (board R13-2 A).
 */
export function sessionWhen(
  s: ActivitySessionView,
  now: number,
  timeZone?: string,
  locale?: string,
): string {
  const when = dayAndTime(s.startedAt, now, timeZone, locale);
  const n = s.changes.filter((c) => !c.read).length;
  const count = n === 0 ? "read only" : `${n} ${n === 1 ? "change" : "changes"}`;
  const paired = s.pairedAt ? `paired ${shortDate(s.pairedAt, timeZone, locale)}` : "";
  const said = [when, onlyWhole(s) ? "" : count, paired];
  return said.filter(Boolean).join(" · ");
}

function shown(name: string): string {
  return cleanUntrustedText(name) || "Unnamed app";
}

/** The one change of a session, when that is folders that were brought in, or the undo of it. */
const onlyWhole = (s: ActivitySessionView): ActivityChangeView | null =>
  s.changes.length === 1 && s.changes[0]?.whole ? s.changes[0] : null;

const whose = (s: ActivitySessionView) => (s.clientKind === "app" ? "You" : shown(s.clientName));

function Tile({ s }: { s: ActivitySessionView }): ReactElement {
  const Picture = { cli: Terminal, app: UserRound, agent: null }[s.clientKind];
  return (
    <span className="sq-activity-tile" data-kind={s.clientKind} aria-hidden="true">
      {Picture ? (
        <Picture size={12} strokeWidth={1.5} absoluteStrokeWidth focusable="false" />
      ) : (
        tileLetter(s.clientName)
      )}
    </span>
  );
}

/** A button that sends an undo once, on a double click or a held Return. */
function UndoButton({
  pending,
  label,
  className,
  onUndo,
  children,
}: {
  pending: boolean;
  label: string;
  className: string;
  onUndo: () => void;
  children: string;
}): ReactElement {
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => handOn(button.current), []);
  return (
    <Button
      ref={button}
      size="sm"
      className={className}
      data-activity-undo=""
      aria-label={pending ? undefined : label}
      aria-disabled={pending || undefined}
      aria-busy={pending || undefined}
      onClick={() => {
        if (!pending) onUndo();
      }}
      onKeyDown={(e) => {
        if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
      }}
    >
      {pending ? "Undoing…" : children}
    </Button>
  );
}

/** A session with "Undo Session": it holds a change that is not undone. */
const undoable = (s: ActivitySessionView) => s.changes.some((c) => !c.read && !c.undone);
/** A change with its own Undo. An app's own undo has none: undoing it would redo the change. */
const hasUndo = (c: ActivityChangeView) => !c.read && !c.undone && !c.undid && !c.whole;

/** A change whose items its line opens. */
const opens = ({ onOpen }: ActivityFeedProps, c: ActivityChangeView) =>
  onOpen !== undefined && !c.read && (c.items ?? 0) > 0;

const wordsOf = (c: ActivityChangeView, brought?: BroughtIn) =>
  c.undid
    ? undidWords(c.undid)
    : c.whole && brought
      ? broughtInWords(c.whole.items, brought)
      : changeWords(c);

/**
 * A row of the list, which takes the focus its button had when that goes (undone, by the person or
 * by the app), so the next Tab goes on from there.
 */
function handOn(button: HTMLButtonElement | null) {
  return () => {
    if (button && button === document.activeElement)
      button.closest<HTMLElement>("[data-entry]")?.focus({ preventScroll: true });
  };
}

function Session({
  s,
  drawn,
  place,
  props,
}: {
  s: ActivitySessionView;
  drawn: DrawnSession;
  place: { "aria-posinset": number; "aria-setsize": number };
  props: ActivityFeedProps;
}): ReactElement {
  const id = useId();
  const name = whose(s);
  const only = onlyWhole(s);
  const brought = props.brought?.get(s.batchId);
  const changed = s.changes.some((c) => !c.read);
  const left = undoable(s);
  const sessionPending = props.undoing.has(`batch:${s.batchId}`);
  return (
    <li
      className="sq-activity-session"
      aria-labelledby={id}
      {...place}
      style={drawn.before ? { marginTop: drawn.before } : undefined}
    >
      <div
        className="sq-activity-head"
        tabIndex={-1}
        data-entry={s.batchId}
        data-row={left ? "head" : "plain-head"}
      >
        <Tile s={s} />
        <span className="sq-activity-who">
          <bdi id={id} className="sq-activity-app">
            {name}
          </bdi>
          <span className="sq-agents-sub">
            {sessionWhen(s, props.now ?? Date.now(), props.timeZone, props.locale)}
          </span>
        </span>
        {!changed ? null : !left ? (
          <span className="sq-activity-tag">Undone</span>
        ) : (
          <UndoButton
            className="sq-activity-undo-session"
            pending={sessionPending}
            label={only ? `Undo: ${wordsOf(only, brought)}` : `Undo Session of ${name}`}
            onUndo={() => props.onUndo({ kind: "batch", id: s.batchId })}
          >
            {only ? "Undo" : "Undo Session"}
          </UndoButton>
        )}
      </div>
      <ul
        className="sq-activity-changes"
        style={drawn.after ? { paddingBottom: drawn.after } : undefined}
      >
        {drawn.rows.map(({ at, before }) => {
          const c = s.changes[at] as ActivityChangeView;
          const words = wordsOf(c, brought);
          const undone = c.undone
            ? undoneWords(c, props.timeZone, props.locale)
            : c.partlyUndone
              ? (["Partly undone", null, ""] as const)
              : null;
          const pending = !c.read && (sessionPending || props.undoing.has(`activity:${c.id}`));
          const said = (
            <>
              {c.undid ? (
                <Undo2
                  className="sq-activity-undid"
                  size={14}
                  absoluteStrokeWidth
                  aria-hidden="true"
                  focusable="false"
                />
              ) : null}
              {words}
            </>
          );
          return (
            <li
              key={c.id}
              className="sq-activity-row"
              tabIndex={-1}
              aria-posinset={at + 1}
              aria-setsize={s.changes.length}
              data-entry={c.id}
              data-row="row"
              data-undone={c.undone ? "" : undefined}
              data-read={c.read ? "" : undefined}
              data-pending={pending ? "" : undefined}
              style={before ? { marginTop: before } : undefined}
            >
              <span className="sq-activity-time">{time(c.at, props.timeZone, props.locale)}</span>
              <span className="sq-activity-text">
                {opens(props, c) ? (
                  <button
                    type="button"
                    className="sq-unbutton sq-activity-open"
                    tabIndex={0}
                    onClick={() => props.onOpen?.(c, s, words)}
                  >
                    <span className="sq-activity-words">{said}</span>
                  </button>
                ) : (
                  <span className="sq-activity-words">{said}</span>
                )}
                {c.read ? (
                  <span className="sq-agents-sub">Reading changes nothing</span>
                ) : undone ? (
                  <span className="sq-agents-sub">
                    {undone[0]}
                    {undone[1] === null ? null : <bdi>{undone[1]}</bdi>}
                    {undone[2]}
                  </span>
                ) : null}
              </span>
              {!hasUndo(c) || sessionPending ? null : (
                <UndoButton
                  className="sq-activity-undo"
                  pending={pending}
                  label={`Undo: ${words}`}
                  onUndo={() => props.onUndo({ kind: "activity", id: c.id })}
                >
                  Undo
                </UndoButton>
              )}
            </li>
          );
        })}
      </ul>
    </li>
  );
}

/** Whether times read on a 12-hour clock ("9:38 PM"): their column is wider, the same on every row. */
const twelveHours = (locale?: string) => {
  const cycle = new Intl.DateTimeFormat(locale ?? dateLocale(), {
    hour: "numeric",
  }).resolvedOptions().hourCycle;
  return cycle === "h12" || cycle === "h11";
};

/** What the Activity page says of its list, which has the page to itself. */
interface OnPage {
  /** Whose sessions these are (null: every app's): another filter is another list, at its top. */
  of?: string | null | undefined;
  /** Older ones are still to be read. */
  more?: boolean | undefined;
}

/** The next key with a button from one, down the list or up it. */
function nextButton(
  props: ActivityFeedProps,
  [session, row]: readonly [number, number],
  dir: 1 | -1,
): string | undefined {
  const { sessions, undoing } = props;
  for (let i = session, r = row + dir; i >= 0 && i < sessions.length; ) {
    const s = sessions[i] as ActivitySessionView;
    const c = s.changes[r];
    if (r === -1 && undoable(s)) return s.batchId;
    if (c && (opens(props, c) || (hasUndo(c) && !undoing.has(`batch:${s.batchId}`)))) return c.id;
    r += dir;
    if (r < -1) r = (sessions[--i]?.changes.length ?? 0) - 1;
    else if (r >= s.changes.length) [i, r] = [i + 1, -1];
  }
  return undefined;
}

/** The sessions, of which only what is in the window or near it is drawn, however many there are. */
function Sessions(props: ActivityFeedProps & OnPage): ReactElement {
  const { sessions } = props;
  const list = useRef<HTMLUListElement>(null);
  const rows = useMemo(
    () =>
      sessions.map((s) => ({
        key: s.batchId,
        undoable: undoable(s),
        rows: s.changes.map((c) => c.id),
      })),
    [sessions],
  );
  const view = useRowsInView(list, rows, props.of !== undefined);
  // Back from the items of a line, the page stands at that line, and the keys go on from it.
  const { start } = props;
  const started = useRef<string | null>(null);
  useEffect(() => {
    if (!start || started.current === start || !view.layout.index.has(start)) return;
    started.current = start;
    view.bring(start);
    const row = list.current?.querySelector<HTMLElement>(`[data-entry="${CSS.escape(start)}"]`);
    const line = row?.querySelector<HTMLElement>(".sq-activity-open") ?? row;
    line?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "center" });
  });
  return (
    <ul
      ref={list}
      className="sq-agents-panel sq-activity-panel"
      data-hours={twelveHours(props.locale) ? "12" : "24"}
      style={{ "--sq-left-out": `${view.after}px` } as CSSProperties}
      onKeyDown={(e) => {
        // The next button may be further on than what is drawn: Tab finds it there all the same.
        const from = e.key === "Tab" && (e.target as Element).closest<HTMLElement>("[data-entry]");
        const place = from && view.layout.index.get(from.dataset.entry ?? "");
        const next = place && nextButton(props, place, e.shiftKey ? -1 : 1);
        if (next) view.bring(next);
      }}
    >
      {view.sessions.map((drawn) => {
        const s = sessions[drawn.at] as ActivitySessionView;
        return (
          <Session
            key={s.batchId}
            s={s}
            drawn={drawn}
            place={{
              "aria-posinset": drawn.at + 1,
              "aria-setsize": props.more ? -1 : sessions.length,
            }}
            props={props}
          />
        );
      })}
    </ul>
  );
}

/**
 * The list, "Nothing yet" once the history is read and empty, nothing while it is being read, or
 * the panel that says it cannot be read.
 */
function List(
  props: ActivityFeedProps & {
    level: 2 | 3;
  } & OnPage,
): ReactElement | null {
  if (props.status === "error") return <Unreadable level={props.level} onRetry={props.onRetry} />;
  if (props.sessions.length > 0) return <Sessions key={props.of} {...props} />;
  return (props.status ?? "ready") === "ready" ? (
    <Empty kept={props.kept} onPage={props.of !== undefined} />
  ) : null;
}

/**
 * Board R13-2 A: the history cannot be read. One panel in place of the list, in the form of the
 * Agents page's own (R8-5): what happened, that the library is fine, what it costs, Try again.
 */
function Unreadable({
  level,
  onRetry,
}: {
  level: 2 | 3;
  onRetry: (() => Promise<void> | undefined) | undefined;
}): ReactElement {
  const id = useId();
  const Title = level === 2 ? "h2" : "h3";
  // Try again reads once: while that read is on its way, a second press (a double click, a held
  // Return) asks nothing more, as the library's own Try again (aria-busy, aria-disabled).
  const [trying, setTrying] = useState(false);
  const busy = useRef(false);
  const retry = () => {
    const read = busy.current ? undefined : onRetry?.();
    if (!read) return;
    busy.current = true;
    setTrying(true);
    void read.finally(() => {
      busy.current = false;
      setTrying(false);
    });
  };
  // Read at last, the panel goes with its button: focus goes to the page's heading, not the body.
  const panel = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = panel.current;
    return () => {
      if (!el?.contains(document.activeElement)) return;
      let up = el.parentElement;
      while (up && !up.querySelector("[data-sq-focus-home]")) up = up.parentElement;
      up?.querySelector<HTMLElement>("[data-sq-focus-home]")?.focus();
    };
  }, []);
  return (
    <section
      ref={panel}
      className="sq-agents-panel sq-agents-fault sq-activity-fault"
      role="status"
      aria-labelledby={id}
    >
      <span className="sq-agents-fault-icon" aria-hidden="true">
        <History size={16} absoluteStrokeWidth focusable="false" />
      </span>
      <Title id={id} className="sq-agents-fault-title">
        Recent activity cannot be read
      </Title>
      <p className="sq-agents-fault-text">
        Squurl could not open its record of what apps did. Your library is not affected.
      </p>
      <p className="sq-agents-fault-text">Until it can be read, nothing here can be undone.</p>
      <span className="sq-agents-fault-actions">
        <Button
          variant="neutral"
          aria-disabled={trying || undefined}
          aria-busy={trying || undefined}
          onClick={retry}
        >
          Try Again
        </Button>
      </span>
    </section>
  );
}

function Empty({ kept, onPage }: { kept?: string | undefined; onPage: boolean }): ReactElement {
  return (
    <div className="sq-agents-panel sq-activity-empty">
      <span className="sq-agents-strong">Nothing yet</span>
      <span className="sq-agents-sub">
        {onPage
          ? "What agents do and the folders you bring in appear here, each with Undo."
          : "What agents do appears here, each change with Undo."}
        {kept ? ` ${kept}` : ""}
      </span>
    </div>
  );
}

/** "Recent activity" on the Agents page: what an agent did last, and the way to all of it. */
export function RecentActivity(props: ActivityFeedProps & { onShowAll: () => void }): ReactElement {
  const id = useId();
  // It stands on the page about agents: what the person did is on the Activity page.
  const last = props.sessions.filter((s) => s.clientKind !== "app").slice(0, 1);
  return (
    <section aria-labelledby={id} className="sq-activity sq-agents-section">
      <div className="sq-agents-h2-row">
        <h2 id={id} className="sq-agents-h2">
          Recent activity
        </h2>
        {last.length > 0 && props.status !== "error" ? (
          <button
            type="button"
            className="sq-unbutton sq-activity-link sq-reach"
            onClick={props.onShowAll}
          >
            All Activity
          </button>
        ) : null}
      </div>
      <List {...props} sessions={last} level={3} />
    </section>
  );
}

export interface ActivityPageProps extends ActivityFeedProps {
  /** Apps with activity, for the filter. */
  apps: readonly { id: string; name: string }[];
  filter: string | null;
  onFilter: (id: string | null) => void;
  /** Older activity the core has not sent: read when the end of the list comes into view. */
  hasMore?: boolean | undefined;
  onLoadMore?: (() => void) | undefined;
  headingRef?: RefObject<HTMLHeadingElement | null> | undefined;
  /** Errors that stay until dismissed (a refused undo), as on the Agents page. */
  notices?: readonly { id: string; text: string }[] | undefined;
  onDismissNotice?: ((id: string) => void) | undefined;
}

/** The Activity page in the Settings rail (R8-6 B): every session, filtered by app. */
export function ActivityPage(props: ActivityPageProps): ReactElement {
  const id = useId();
  const end = useRef<HTMLDivElement>(null);
  const { hasMore, onLoadMore } = props;
  useEffect(() => {
    const el = end.current;
    if (!el || !hasMore || !onLoadMore || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((e) => {
      if (e.some((x) => x.isIntersecting)) onLoadMore();
    });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, onLoadMore]);
  return (
    <section className="sq-agents sq-activity sq-activity-page" aria-labelledby={id}>
      <header className="sq-agents-header sq-activity-page-header">
        <div className="sq-agents-intro">
          <h1
            id={id}
            ref={props.headingRef}
            tabIndex={-1}
            className="sq-agents-title"
            data-sq-focus-home=""
          >
            Activity
          </h1>
          <p className="sq-agents-lede">
            Everything agents did in your library, and every folder you brought in, newest first.
            Undo one change or a whole session.
            {props.kept ? ` ${props.kept}` : ""}
          </p>
        </div>
        {props.apps.length > 0 ? (
          <SegmentedControl
            label="Show"
            className="sq-activity-filter"
            value={props.filter ?? "all"}
            onValueChange={(v) => props.onFilter(v === "all" ? null : v)}
            options={[
              { value: "all", label: "All Apps" },
              ...props.apps.map((a) => ({ value: a.id, label: shown(a.name) })),
            ]}
          />
        ) : null}
      </header>
      {(props.notices ?? []).map((n) => (
        <div key={n.id} className="sq-agents-panel sq-agents-banner" role="alert">
          <span className="sq-agents-grow">{n.text}</span>
          <Button variant="neutral" onClick={() => props.onDismissNotice?.(n.id)}>
            Dismiss
          </Button>
        </div>
      ))}
      {/* The lede says how long activity is kept; the page's empty state is not drawn with it. */}
      <List {...props} kept={undefined} level={2} of={props.filter} more={hasMore} />
      <div ref={end} aria-hidden="true" />
    </section>
  );
}
