import { Pause } from "lucide-react";
import type { ReactElement, ReactNode, Ref } from "react";
import { IconButton } from "./Button.tsx";
import { Glass } from "./Glass.tsx";
import { Icon } from "./util.tsx";

export interface AgentCapsuleProps {
  /** Who works and what, with the agents' icon in Ember: the host's button that says what agents just did. */
  children: ReactNode;
  /** Pauses every agent. Sent once: a double click or a held Return sends nothing more. */
  onPause: () => void;
  /** A pause on its way: the button waits. */
  pausing?: boolean;
  /** Fading out: the last app stopped. */
  leaving?: boolean;
  /** Laid out but neither seen nor reachable: the window is too narrow for it (the host says where). */
  folded?: boolean;
  ref?: Ref<HTMLElement>;
}

/**
 * The agent capsule (recipes §11): while an agent works, the agents button leaves the actions capsule
 * for its own glass capsule with the icon in Ember, the thin Ember edge, who and what, and Pause. It
 * crossfades in and out over `--sq-dur-crossfade` (Reduce Motion: no fade); nothing pulses.
 */
export function AgentCapsule({
  children,
  onPause,
  pausing = false,
  leaving = false,
  folded = false,
  ref,
}: AgentCapsuleProps): ReactElement {
  return (
    <Glass
      {...(ref ? { ref } : {})}
      className="sq-agent-capsule"
      data-leaving={leaving ? "" : undefined}
      data-folded={folded ? "" : undefined}
      inert={folded || undefined}
    >
      {children}
      <IconButton
        label="Pause"
        aria-disabled={pausing || undefined}
        aria-busy={pausing || undefined}
        onClick={(e) => {
          if (!pausing && e.detail <= 1) onPause();
        }}
        onKeyDown={(e) => {
          if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
        }}
      >
        <Icon icon={Pause} size={14} />
      </IconButton>
    </Glass>
  );
}
