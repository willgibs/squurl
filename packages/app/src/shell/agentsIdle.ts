// What the agents popover says while no app is connected, and what its one button leads to.
import type { AgentsAtWork } from "./AgentsPopover.tsx";
import { agentName } from "./messages.ts";

export interface IdleWords {
  title: string;
  text: string | null;
  /** The button's, which opens Settings on Agents. */
  action: string;
}

export function idleWords({ access, paired }: AgentsAtWork["idle"]): IdleWords {
  if (!access) {
    return {
      title: "Agents are off",
      text: "Turn them on to let apps on this Mac work with your library.",
      action: "Turn On Agents…",
    };
  }
  const [one] = paired ?? [];
  return {
    title: "No agent is working",
    text:
      paired === null
        ? null
        : one === undefined
          ? "Connect an app, and it asks you here before it can do anything."
          : paired?.length === 1
            ? `${agentName(one)} is paired but not connected.`
            : `${paired?.length.toLocaleString("en-US")} apps are paired, but none is connected.`,
    action: "Connect an App",
  };
}
