// What the agents button opens: the apps that are connected, what they did since this window opened,
// with Undo on a change, and Pause; with none connected, that, and the way to connect one.
import type { UndoTarget } from "@squurl/api/types";
import {
  type ActivityChange,
  type ActivitySession,
  type ActivityStore,
  type ChangeCondition,
  undoKey,
} from "@squurl/data";
import {
  AgentMark,
  AppTile,
  Button,
  cleanUntrustedText,
  Icon,
  PopoverContent,
  tileLetter,
} from "@squurl/ui";
import { ChevronRight } from "lucide-react";
import {
  type ComponentProps,
  type ReactElement,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type { AgentsAtWork } from "./AgentsPopover.tsx";
import { ACTIVITY_KEPT, agentAgo, agentRowWords, undoRefused } from "./agentDid.ts";
import { useActivity } from "./agentStores.ts";
import { idleWords } from "./agentsIdle.ts";
import { changeOfLine } from "./changeOfLine.ts";
import { agentName } from "./messages.ts";

/** One thing agent apps did, ready to show. */
interface AgentDone {
  key: string;
  words: string;
  /** "<App> · 2 min ago". */
  who: string;
  /** A change and its undo; null for a batch of reads only. */
  change: { undo: UndoTarget; undone?: "you" | "app" | undefined; pending: boolean } | null;
  /** The items it speaks of, where it speaks of any. */
  opens: ChangeCondition | null;
}

/**
 * What agent apps did, from the events this window received; a row's words, a change's undone state
 * and its undo from the activity store, as the Agents page's feed has them, read while the popover
 * is open. An undo made here is the person's own change: it goes on the shell's undo log (no
 * toast), as the feed's does.
 */
function useDone({ client, watch, open, onUndone, notice }: AgentsAtWork): {
  rows: readonly AgentDone[];
  /** Activity holds something. */
  history: boolean;
  undo(target: UndoTarget): void;
} {
  const activity = useActivity(client, open);
  // "How long ago" moves on while the popover is open.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, [open]);

  // The button is drawn again with each event, and this with it.
  const seen = watch?.getSnapshot().rows ?? [];
  const changes = new Map<string, ActivityChange>();
  const sessions = (activity.snap?.sessions ?? []).filter((s) => s.clientKind !== "app");
  const opened = new Map<string, readonly [ActivityChange, ActivitySession]>();
  for (const s of sessions)
    for (const c of s.changes) {
      for (const id of c.whole?.parts ?? [c.id]) changes.set(id, c);
      // Here each act of a line of many is a line of its own.
      for (const id of c.whole?.parts ?? c.run ?? [c.id])
        opened.set(id, [c.run ? { ...c, id, run: [id] } : c, s]);
    }
  const now = watch?.now() ?? Date.now();
  const rows: AgentDone[] = [];
  for (const r of seen) {
    const c = r.activityId ? changes.get(r.activityId) : undefined;
    // A read has no words of its own: it waits for the history's, as the feed shows it.
    if (r.read && !c && !r.summary) continue;
    // What the library recorded in parts is undone whole.
    const undo: UndoTarget | null = c?.whole
      ? { kind: "batch", id: c.whole.batchId }
      : r.activityId
        ? { kind: "activity", id: r.activityId }
        : null;
    const words = agentRowWords(r, c);
    const line = r.activityId && opened.get(r.activityId);
    rows.push({
      key: r.key,
      words,
      opens: line ? changeOfLine(...line, words) : null,
      who: `${agentName(r.clientName)} · ${agentAgo(now - r.at)}`,
      change:
        undo && !r.read
          ? { undo, undone: c?.undone, pending: activity.snap?.undoing.has(undoKey(undo)) ?? false }
          : null,
    });
  }
  // A read changes nothing, so no `changes` event reads the history again: each read that arrives
  // while the popover is open does, for its words (and its count, as reads of a kind merge).
  const history = activity.store;
  const readsSeen = seen.flatMap((r) => (r.read ? [`${r.key}@${r.at}`] : [])).join(" ");
  const asked = useRef<{ store: ActivityStore | null; seen: string }>({ store: null, seen: "" });
  useEffect(() => {
    const was = asked.current;
    asked.current = { store: history, seen: readsSeen };
    // A new store reads the history as it starts.
    if (history && was.store === history && was.seen !== readsSeen) void history.refresh();
  }, [history, readsSeen]);

  // The feed's undo: one per change at a time; a refusal leaves the row as it was.
  const sending = useRef(new Set<string>());
  const undo = useCallback(
    (target: UndoTarget) => {
      const key = undoKey(target);
      if (!history || sending.current.has(key)) return;
      sending.current.add(key);
      history
        .undo(target)
        .finally(() => sending.current.delete(key))
        .then(
          (back) => {
            if (back) onUndone(back);
          },
          (e: unknown) => notice(undoRefused(e)),
        );
    },
    [history, onUndone, notice],
  );

  return {
    rows,
    history: rows.length > 0 || sessions.length > 0,
    undo,
  };
}

/** The popover (w6), inside the toolbar's popover root. */
export interface AgentsPanelProps {
  agents: AgentsAtWork;
  /** Settings, on one of the two pages about agents, or the items that a line speaks of. */
  onOpenPage: (page: "agents" | "activity" | ChangeCondition) => void;
  anchor: ComponentProps<typeof PopoverContent>["anchor"];
  finalFocus: ComponentProps<typeof PopoverContent>["finalFocus"];
}

export function AgentsPanel({
  agents,
  onOpenPage,
  anchor,
  finalFocus,
}: AgentsPanelProps): ReactElement {
  const a = agents;
  const { rows, history, undo } = useDone(a);
  const label = useId();
  const said = useId();
  const paused = a.state === "paused";
  const idle = a.state === "idle" ? idleWords(a.idle) : null;
  const waiting = a.pausing || a.resuming;
  return (
    <PopoverContent
      title="Agents"
      align="end"
      className="sq-shell-agents-pop"
      anchor={anchor}
      finalFocus={finalFocus}
    >
      <span className="sq-shell-agents-mark" aria-hidden="true">
        <AgentMark working={a.state === "working"} />
      </span>
      <Button
        size="sm"
        className="sq-shell-agents-all"
        aria-disabled={waiting || undefined}
        aria-busy={waiting || undefined}
        aria-describedby={idle ? said : undefined}
        onClick={(e) => {
          if (waiting || e.detail > 1) return;
          if (idle) onOpenPage("agents");
          else if (paused) a.resume();
          else a.pause();
        }}
        onKeyDown={(e) => {
          if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
        }}
      >
        {a.resuming
          ? "Resuming…"
          : a.pausing
            ? "Pausing…"
            : (idle?.action ?? (paused ? "Resume All" : "Pause All"))}
      </Button>
      {/* Round 15: between the head and the foot, the apps and "Recent activity" scroll as one. */}
      <div className="sq-shell-agents-middle">
        {idle ? (
          <div id={said} className="sq-shell-agents-idle">
            <p className="sq-shell-agents-idle-title">{idle.title}</p>
            {idle.text ? <p>{idle.text}</p> : null}
          </div>
        ) : null}
        {a.connected.length > 0 ? (
          <ul className="sq-shell-agents-apps">
            {a.connected.map((app) => (
              <li key={app.id} className="sq-shell-agents-app">
                <AppTile className="sq-activity-tile" icon={app.icon}>
                  {tileLetter(app.name)}
                </AppTile>
                <bdi className="sq-shell-agents-name">
                  {cleanUntrustedText(app.name) || "Unnamed app"}
                </bdi>
                <span className="sq-shell-agents-state">
                  <span
                    className={app.working ? "sq-agents-dot" : "sq-shell-agents-dot"}
                    aria-hidden="true"
                  />
                  {app.working ? "Working now" : "Connected"}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {rows.length > 0 ? (
          <>
            {idle || a.connected.length > 0 ? <hr className="sq-menu-separator" /> : null}
            <h3 id={label} className="sq-menu-group-label sq-shell-agents-label">
              Recent activity
            </h3>
            <ul className="sq-shell-agents-done" aria-labelledby={label}>
              {rows.map((r) => (
                <Done key={r.key} row={r} onUndo={undo} onOpen={onOpenPage} />
              ))}
            </ul>
          </>
        ) : null}
      </div>
      {idle && !history ? null : (
        <div className="sq-shell-agents-foot">
          <span>{ACTIVITY_KEPT}</span>
          <button
            type="button"
            className="sq-unbutton sq-shell-agents-link sq-reach"
            onClick={() => onOpenPage(idle ? "activity" : "agents")}
          >
            {idle ? "Open Activity" : "Open Agents Page"}
            <Icon icon={ChevronRight} size={12} />
          </button>
        </div>
      )}
    </PopoverContent>
  );
}

function Done({
  row,
  onUndo,
  onOpen,
}: {
  row: AgentDone;
  onUndo: (target: UndoTarget) => void;
  onOpen: (change: ChangeCondition) => void;
}): ReactElement {
  const c = row.change;
  const { opens } = row;
  return (
    <li className="sq-shell-agents-row" data-pending={c?.pending ? "" : undefined}>
      <span className="sq-shell-agents-text">
        {opens ? (
          <button
            type="button"
            className="sq-unbutton sq-activity-open"
            tabIndex={0}
            onClick={() => onOpen(opens)}
          >
            <span className="sq-shell-agents-words">{row.words}</span>
          </button>
        ) : (
          <span className="sq-shell-agents-words">{row.words}</span>
        )}
        <span className="sq-shell-agents-who">{row.who}</span>
      </span>
      {c === null ? null : c.undone ? (
        <span className="sq-activity-tag">{c.undone === "you" ? "Undone by you" : "Undone"}</span>
      ) : (
        <Button
          size="sm"
          className="sq-shell-agents-undo"
          aria-label={c.pending ? undefined : `Undo: ${row.words}`}
          aria-disabled={c.pending || undefined}
          aria-busy={c.pending || undefined}
          onClick={() => {
            if (!c.pending) onUndo(c.undo);
          }}
          onKeyDown={(e) => {
            if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
          }}
        >
          {c.pending ? "Undoing…" : "Undo"}
        </Button>
      )}
    </li>
  );
}
