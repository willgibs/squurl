import { History, Terminal } from "lucide-react";
import { type ReactElement, type RefObject, useEffect, useId, useRef } from "react";
import { lastUsed, timeOfDay } from "./AgentsPage.tsx";
import { Button } from "./Button.tsx";
import { SegmentedControl } from "./SegmentedControl.tsx";
import { cleanUntrustedText, tileLetter } from "./untrusted.ts";

// What agents did (board R8-6): "Recent activity" beside Paired apps (option A) and the Activity
// page behind "Show all" (option B). Sessions sit under a small app tile with a header (app, when,
// count) and "Undo session"; a change shows "Undo" only while its row is hovered or holds keyboard
// focus. An undone session stays, marked "Undone", and its rows say "Undone by you" (or "Undone"
// when the app undid the change itself). A history that could not be read shows one panel in place
// of the list (board R13-2, A), never "Nothing yet", which would be false.
// A read is a row without Undo ("Reading changes nothing"); a session of reads only says "read
// only" and has no "Undo session"; elsewhere a session counts its changes only. The host passes the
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
  /** A read: it changed nothing, so it has no Undo. */
  read?: { calls: number; items: number } | undefined;
}

/** One session (a batch) of one app, newest change first. */
export interface ActivitySessionView {
  batchId: string;
  clientId: string;
  /** Untrusted. */
  clientName: string;
  clientKind: "agent" | "cli";
  startedAt: string;
  changes: readonly ActivityChangeView[];
}

export type ActivityUndo = { kind: "activity"; id: string } | { kind: "batch"; id: string };

export interface ActivityFeedProps {
  sessions: readonly ActivitySessionView[];
  /** Undos on their way, as `activity:<id>` or `batch:<id>`: shown as pending, nothing undone yet. */
  undoing: ReadonlySet<string>;
  onUndo: (target: ActivityUndo) => void;
  /** error: the history could not be read; a panel with Try again, never "Nothing yet". */
  status?: "loading" | "ready" | "error" | undefined;
  /** Try again on that panel: reads the history again. */
  onRetry?: (() => void) | undefined;
  /** Clock and time zone (stories pin both). */
  now?: number | undefined;
  timeZone?: string | undefined;
  /** Locale for times (default: the person's own; tests pin one). */
  locale?: string | undefined;
  /** "Kept on this Mac for … days.", from the host: under the list and in the empty state. */
  kept?: string | undefined;
}

/** Plain words for a change the core gave no summary for. */
const WORDS: Record<string, string> = {
  "items.add": "Added items",
  "items.update": "Edited an item",
  "items.trash": "Moved items to Trash",
  "items.restore": "Restored items from Trash",
  "items.hide": "Hid items",
  "items.unhide": "Showed hidden items",
  "collections.create": "Created a collection",
  "collections.update": "Edited a collection",
  "collections.delete": "Deleted a collection",
  "collections.addItems": "Added items to a collection",
  "collections.removeItems": "Removed items from a collection",
  "collections.reorder": "Reordered collections",
  "tags.add": "Tagged items",
  "tags.remove": "Removed a tag from items",
  "tags.rename": "Renamed a tag",
  "tags.update": "Edited a tag",
  "tags.delete": "Deleted a tag",
  "history.undo": "Undid a change",
  "sync.upsert": "Synced items",
};

/**
 * A change in words: the core's summary, cleaned and capped, or the table's words. A read the core
 * gave no summary for has no words (none are drawn), never "Changed your library".
 */
export function changeWords(c: Pick<ActivityChangeView, "command" | "summary" | "read">): string {
  const said = c.summary ? cleanUntrustedText(c.summary, 120) : "";
  if (said || c.read) return said;
  return WORDS[c.command] || "Changed your library";
}

const time = (iso: string, timeZone?: string, locale?: string) =>
  timeOfDay(Date.parse(iso), timeZone, locale);

/**
 * "Today, 9:38 PM · 3 changes", "Tuesday, 2:05 PM · read only", "Nov 2, 9:12 AM · 2 changes" (in
 * the person's locale): a session counts its changes, never its reads.
 */
export function sessionWhen(
  s: ActivitySessionView,
  now: number,
  timeZone?: string,
  locale?: string,
): string {
  const day = lastUsed(s.startedAt, now, timeZone, locale);
  const at = time(s.startedAt, timeZone, locale);
  const n = s.changes.filter((c) => !c.read).length;
  const count = n === 0 ? "read only" : `${n} ${n === 1 ? "change" : "changes"}`;
  return `${day === at ? "Today" : day}, ${at} · ${count}`;
}

const shown = (name: string) => cleanUntrustedText(name) || "Unnamed app";

function Tile({ s }: { s: ActivitySessionView }): ReactElement {
  return (
    <span className="sq-activity-tile" data-kind={s.clientKind} aria-hidden="true">
      {s.clientKind === "cli" ? (
        <Terminal size={12} strokeWidth={1.5} absoluteStrokeWidth focusable="false" />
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
  return (
    <Button
      size="sm"
      className={className}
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

function Session({ s, props }: { s: ActivitySessionView; props: ActivityFeedProps }): ReactElement {
  const id = useId();
  const name = shown(s.clientName);
  const changes = s.changes.filter((c) => !c.read);
  const left = changes.filter((c) => !c.undone);
  const sessionPending = props.undoing.has(`batch:${s.batchId}`);
  return (
    <li className="sq-activity-session" aria-labelledby={id}>
      <div className="sq-activity-head">
        <Tile s={s} />
        <span className="sq-activity-who">
          <bdi id={id} className="sq-activity-app">
            {name}
          </bdi>
          <span className="sq-agents-sub">
            {sessionWhen(s, props.now ?? Date.now(), props.timeZone, props.locale)}
          </span>
        </span>
        {changes.length === 0 ? null : left.length === 0 ? (
          <span className="sq-activity-tag">Undone</span>
        ) : (
          <UndoButton
            className="sq-activity-undo-session"
            pending={sessionPending}
            label={`Undo session of ${name}`}
            onUndo={() => props.onUndo({ kind: "batch", id: s.batchId })}
          >
            Undo session
          </UndoButton>
        )}
      </div>
      <ul className="sq-activity-changes">
        {s.changes.map((c) => {
          const words = changeWords(c);
          const pending = !c.read && (sessionPending || props.undoing.has(`activity:${c.id}`));
          return (
            <li
              key={c.id}
              className="sq-activity-row"
              data-undone={c.undone ? "" : undefined}
              data-read={c.read ? "" : undefined}
              data-pending={pending ? "" : undefined}
            >
              <span className="sq-activity-time">{time(c.at, props.timeZone, props.locale)}</span>
              <span className="sq-activity-text">
                <span className="sq-activity-words">{words}</span>
                {c.read ? (
                  <span className="sq-agents-sub">Reading changes nothing</span>
                ) : c.undone ? (
                  <span className="sq-agents-sub">
                    {c.undone === "you" ? "Undone by you" : "Undone"}
                  </span>
                ) : null}
              </span>
              {c.read || c.undone || sessionPending ? null : (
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
  const cycle = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hourCycle;
  return cycle === "h12" || cycle === "h11";
};

function Sessions(props: ActivityFeedProps): ReactElement {
  return (
    <ul
      className="sq-agents-panel sq-activity-panel"
      data-hours={twelveHours(props.locale) ? "12" : "24"}
    >
      {props.sessions.map((s) => (
        <Session key={s.batchId} s={s} props={props} />
      ))}
    </ul>
  );
}

/**
 * The list, "Nothing yet" once the history is read and empty, nothing while it is being read, or
 * the panel that says it cannot be read.
 */
function List(props: ActivityFeedProps & { level: 2 | 3 }): ReactElement | null {
  if (props.status === "error") return <Unreadable level={props.level} onRetry={props.onRetry} />;
  if (props.sessions.length > 0) return <Sessions {...props} />;
  return (props.status ?? "ready") === "ready" ? <Empty kept={props.kept} /> : null;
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
  onRetry: (() => void) | undefined;
}): ReactElement {
  const id = useId();
  const Title = level === 2 ? "h2" : "h3";
  return (
    <section
      className="sq-agents-panel sq-agents-fault sq-activity-fault"
      role="status"
      aria-labelledby={id}
    >
      <span className="sq-agents-fault-icon" aria-hidden="true">
        <History size={16} absoluteStrokeWidth focusable="false" />
      </span>
      <Title id={id} className="sq-agents-fault-title">
        Recent activity can’t be read
      </Title>
      <p className="sq-agents-fault-text">
        Squurl couldn’t open its record of what apps did. Your library isn’t affected.
      </p>
      <p className="sq-agents-fault-text">Until it can be read, nothing here can be undone.</p>
      <span className="sq-agents-fault-actions">
        <Button variant="neutral" onClick={() => onRetry?.()}>
          Try again
        </Button>
      </span>
    </section>
  );
}

function Empty({ kept }: { kept?: string | undefined }): ReactElement {
  return (
    <div className="sq-agents-panel sq-activity-empty">
      <span className="sq-agents-strong">Nothing yet</span>
      <span className="sq-agents-sub">
        What agents do appears here, each change with Undo.{kept ? ` ${kept}` : ""}
      </span>
    </div>
  );
}

/** How many sessions "Recent activity" shows. */
export const RECENT_SESSIONS = 3;

/** "Recent activity", the right-hand column of the Agents page (R8-6 A). */
export function RecentActivity(props: ActivityFeedProps & { onShowAll: () => void }): ReactElement {
  const id = useId();
  const recent = props.sessions.slice(0, RECENT_SESSIONS);
  return (
    <section aria-labelledby={id} className="sq-activity sq-agents-section">
      <div className="sq-agents-h2-row">
        <h2 id={id} className="sq-agents-h2">
          Recent activity
        </h2>
        {recent.length > 0 && props.status !== "error" ? (
          <button type="button" className="sq-unbutton sq-activity-link" onClick={props.onShowAll}>
            Show all
          </button>
        ) : null}
      </div>
      <List {...props} sessions={recent} level={3} />
      {recent.length > 0 && props.kept ? (
        <p className="sq-agents-sub sq-activity-kept">{props.kept}</p>
      ) : null}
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
            Everything agents did in your library, newest first. Undo one change or a whole session.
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
              { value: "all", label: "All apps" },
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
      <List {...props} kept={undefined} level={2} />
      <div ref={end} aria-hidden="true" />
    </section>
  );
}
