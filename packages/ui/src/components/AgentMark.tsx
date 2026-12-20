import { Bot } from "lucide-react";
import type { ReactElement } from "react";

/**
 * An agent app: the toolbar's button, the Settings rail, and beside what an agent did. One of the
 * interface's own line icons, in the color of what holds it; Ember while an agent works. Squurl's
 * mark is the brand's alone (BrandMark). Decorative; the control that holds it carries the name.
 */
export function AgentMark({
  working = false,
  size = 16,
}: {
  working?: boolean;
  size?: number;
}): ReactElement {
  return (
    <Bot
      className="sq-icon sq-agent-mark"
      size={size}
      strokeWidth={1.5}
      absoluteStrokeWidth
      aria-hidden="true"
      focusable="false"
      data-working={working ? "" : undefined}
    />
  );
}
