import type { ReactElement } from "react";

/**
 * The 16 px pixel acorn (recipes §2), idle: nut and cap in the neutral agent-idle greys. The
 * working state (an Ember cap in the agent capsule, §11) is not built yet. Decorative; the button
 * that holds it carries the name.
 */
export function AgentMark(): ReactElement {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
      className="sq-agent-mark"
      style={{ shapeRendering: "crispEdges", display: "block" }}
    >
      <path
        fill="var(--sq-agent-idle-nut)"
        d="M8 0h2v1h-2zM7 1h2v1h-2zM2 6h12v1h-12zM2 7h2v1h-2zM5 7h9v1h-9zM2 8h2v1h-2zM5 8h9v1h-9zM2 9h2v1h-2zM5 9h9v1h-9zM3 10h10v1h-10zM3 11h10v1h-10zM4 12h8v1h-8zM5 13h6v1h-6zM6 14h4v1h-4zM7 15h2v1h-2z"
      />
      <path
        fill="var(--sq-agent-idle-cap)"
        d="M4 2h8v1h-8zM2 3h12v1h-12zM1 4h14v1h-14zM1 5h14v1h-14z"
      />
    </svg>
  );
}
