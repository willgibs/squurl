// What the agents button opens: the apps that are connected, what they just did, and Pause; with none
// connected, that, and the way to connect one.

import type { ActivityID } from "@squurl/api/types";
import {
  AgentMark,
  Button,
  cleanUntrustedText,
  Icon,
  PopoverContent,
  tileLetter,
} from "@squurl/ui";
import { ChevronRight } from "lucide-react";
import { type ComponentProps, type ReactElement, useId } from "react";
import type { AgentDone, AgentsAtWork } from "./AgentsPopover.tsx";
import { idleWords } from "./agentsIdle.ts";
import { ACTIVITY_KEPT } from "./messages.ts";

/** The popover (w6), inside the toolbar's popover root. */
export interface AgentsPanelProps {
  agents: AgentsAtWork;
  /** Settings, on one of the two pages about agents. */
  onOpenPage: (page: "agents" | "activity") => void;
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
      {/* Round 15: between the head and the foot, the apps and "Just now" scroll as one. */}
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
                <span className="sq-activity-tile" aria-hidden="true">
                  {tileLetter(app.name)}
                </span>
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
        {a.rows.length > 0 ? (
          <>
            {idle || a.connected.length > 0 ? <hr className="sq-menu-separator" /> : null}
            <h3 id={label} className="sq-menu-group-label sq-shell-agents-label">
              Just now
            </h3>
            <ul className="sq-shell-agents-done" aria-labelledby={label}>
              {a.rows.map((r) => (
                <Done key={r.key} row={r} onUndo={a.undo} />
              ))}
            </ul>
          </>
        ) : null}
      </div>
      {idle && !a.idle.history ? null : (
        <div className="sq-shell-agents-foot">
          <span>{ACTIVITY_KEPT}</span>
          <button
            type="button"
            className="sq-unbutton sq-shell-agents-link"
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

function Done({ row, onUndo }: { row: AgentDone; onUndo: (id: ActivityID) => void }): ReactElement {
  const c = row.change;
  return (
    <li className="sq-shell-agents-row" data-pending={c?.pending ? "" : undefined}>
      <span className="sq-shell-agents-text">
        <span className="sq-shell-agents-words">{row.words}</span>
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
            if (!c.pending) onUndo(c.id);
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
