// An app at work, as the toolbar and an open board show it: the words in the agent capsule, and how
// long the capsule stays.
import { AgentCapsule, AgentMark, Popover, PopoverTrigger, tileLetter } from "@squurl/ui";
import {
  type ReactElement,
  type Ref,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { AgentsPanelProps } from "./AgentsPanel.tsx";
import type { AgentsAtWork } from "./AgentsPopover.tsx";
import { AgentsPopoverContent } from "./AgentsPopover.tsx";
import { agentIsVerb, agentsWorking } from "./messages.ts";

/** The capsule stays through its fade out, with the words it had. */
export function useAtWork(
  a: AgentsAtWork,
  capsule: RefObject<HTMLElement | null>,
): { shown: boolean; leaving: boolean; apps: AgentsAtWork["working"] } {
  const working = a.state === "working";
  const [shown, setShown] = useState(working);
  const [leaving, setLeaving] = useState(false);
  const apps = useRef(a.working);
  if (working) apps.current = a.working;
  useLayoutEffect(() => {
    if (working) {
      setShown(true);
      setLeaving(false);
    } else if (shown) {
      setLeaving(true);
    }
  }, [working, shown]);
  // Without a fade (Reduce Motion) it leaves at once; otherwise when its fade ends.
  useLayoutEffect(() => {
    if (!leaving) return;
    const done = () => {
      setShown(false);
      setLeaving(false);
    };
    const el = capsule.current;
    if (!el || getComputedStyle(el).animationName === "none") {
      done();
      return;
    }
    el.addEventListener("animationend", done, { once: true });
    const t = setTimeout(done, 1000);
    return () => {
      el.removeEventListener("animationend", done);
      clearTimeout(t);
    };
  }, [leaving, capsule]);
  return { shown, leaving, apps: apps.current };
}

/** The icon, and who does what. `room` is the most the app's name may take, once it is known. */
export function AgentWords({
  apps,
  name,
  room,
}: {
  apps: AgentsAtWork["working"];
  name?: Ref<HTMLSpanElement>;
  room?: number | undefined;
}): ReactElement {
  const one = apps.length === 1 ? apps[0] : undefined;
  const [who, is] = one ? agentIsVerb(one) : [];
  return (
    <>
      <AgentMark working />
      {apps.length > 1 ? (
        <span className="sq-shell-agent-tiles" aria-hidden="true">
          {apps.slice(0, 3).map((w) => (
            <span key={w.clientId} className="sq-activity-tile">
              {tileLetter(w.name)}
            </span>
          ))}
        </span>
      ) : null}
      {one ? (
        <span className="sq-shell-agent-text">
          <span
            {...(name ? { ref: name } : {})}
            dir="auto"
            className="sq-shell-agent-name"
            style={room === undefined ? undefined : { maxWidth: room }}
          >
            {who}
          </span>
          <span className="sq-shell-agent-verb">{is}</span>
        </span>
      ) : (
        <span className="sq-shell-agent-text">{agentsWorking(apps)}</span>
      )}
    </>
  );
}

/**
 * Over an open board, where the toolbar is not: while an app works, who and what with Pause, and a
 * click on the words opens what agents just did, each with its Undo. The popover hangs from the
 * capsule's place, so it stays put when the app stops.
 */
export function BoardAgents({
  agents: a,
  onOpenPage,
  back,
}: {
  agents: AgentsAtWork;
  onOpenPage: AgentsPanelProps["onOpenPage"];
  /** Where the focus goes when what had it has left. */
  back: () => HTMLElement | null;
}): ReactElement {
  const place = useRef<HTMLDivElement>(null);
  const capsule = useRef<HTMLElement>(null);
  const words = useRef<HTMLButtonElement>(null);
  const { shown, leaving, apps } = useAtWork(a, capsule);
  return (
    <Popover open={a.open} onOpenChange={(open) => a.setOpen(open)}>
      <div ref={place} className="sq-board-agents">
        {shown ? (
          <AgentCapsule ref={capsule} onPause={a.pause} pausing={a.pausing} leaving={leaving}>
            <PopoverTrigger
              ref={words}
              render={<button type="button" className="sq-unbutton sq-shell-agent-words" />}
            >
              <AgentWords apps={apps} />
            </PopoverTrigger>
          </AgentCapsule>
        ) : null}
      </div>
      <AgentsPopoverContent
        agents={a}
        onOpenPage={onOpenPage}
        anchor={place}
        finalFocus={() => words.current ?? back()}
      />
    </Popover>
  );
}
