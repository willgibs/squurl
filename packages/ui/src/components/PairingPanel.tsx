import { AlertDialog } from "@base-ui/react/alert-dialog";
import {
  type KeyboardEvent,
  type ReactElement,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "./Button.tsx";
import { cleanUntrustedText, tileLetter } from "./untrusted.ts";

/** What a paired app may do. Each level includes the ones before it. */
export type PairingLevel = "read" | "add" | "organize";

// Copy exactly as drawn on board R4-Pairing, option B (recipes §15).
const LEVELS: readonly { level: PairingLevel; name: string; desc: string }[] = [
  { level: "read", name: "Read", desc: "See saves, collections and boards" },
  { level: "add", name: "Add", desc: "Also save new items to your Inbox" },
  { level: "organize", name: "Organise", desc: "Also tag, file, arrange and move to Trash" },
];

/** Neither button takes input for this long after the panel appears. */
export const PAIRING_ARM_MS = 500;

export interface PairingPanelProps {
  open: boolean;
  /** The name the requesting program declared. Untrusted: cleaned and capped here. */
  appName: string;
  /** Who is asking. The board's subtitle names the MCP server, so only agents get it. */
  kind?: string;
  level: PairingLevel;
  onLevelChange: (level: PairingLevel) => void;
  /** An answer is being sent: the buttons and rows take no input. */
  busy?: boolean;
  onAllow: (level: PairingLevel) => void;
  onDecline: () => void;
  /** Escape: closed without an answer. */
  onDismiss: () => void;
  /** The exit motion finished. */
  onClosed?: () => void;
  /** Changes when the panel shows a different request: arming starts again. */
  requestKey?: string;
  /** Clock for the arming delay; tests pass a controlled one. Default `performance.now`. */
  now?: () => number;
  armMs?: number;
  /** Stories only: draws one row hovered or keyboard-focused. */
  previewRow?: { level: PairingLevel; state: "hover" | "focus" };
}

/**
 * The pairing panel (recipes §15, option B): an agent app asks to connect and the person picks
 * what it may do, then allows or declines. A modal alert dialog over a scrim. Focus starts on
 * the chosen level and never on Allow; Return and Space allow only from the Allow button itself,
 * and neither button takes input for the first 500 ms, so typing that was meant for something
 * else cannot answer it.
 */
export function PairingPanel({
  open,
  appName,
  kind = "agent",
  level,
  onLevelChange,
  busy = false,
  onAllow,
  onDecline,
  onDismiss,
  onClosed,
  requestKey,
  now = defaultNow,
  armMs = PAIRING_ARM_MS,
  previewRow,
}: PairingPanelProps): ReactElement {
  const id = useId();
  const name = cleanUntrustedText(appName) || "An app";
  const radios = useRef<(HTMLButtonElement | null)[]>([]);
  const checkedRef = useRef<HTMLButtonElement | null>(null);
  // Keyboard rings show once the person uses the keyboard in the panel, not on the first,
  // programmatic focus.
  const [keyed, setKeyed] = useState(false);

  const openedAt = useRef(Number.NEGATIVE_INFINITY);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-arms per request.
  useLayoutEffect(() => {
    if (open) openedAt.current = now();
    setKeyed(false);
  }, [open, requestKey]);
  const armed = useCallback(() => now() - openedAt.current >= armMs, [now, armMs]);

  const choose = (next: PairingLevel) => {
    if (!busy && next !== level) onLevelChange(next);
  };

  const onRadioKey = (e: KeyboardEvent<HTMLButtonElement>, at: number) => {
    const step =
      e.key === "ArrowDown" || e.key === "ArrowRight"
        ? 1
        : e.key === "ArrowUp" || e.key === "ArrowLeft"
          ? -1
          : 0;
    if (step !== 0) {
      e.preventDefault();
      const n = (at + step + LEVELS.length) % LEVELS.length;
      const next = LEVELS[n];
      if (next) choose(next.level);
      radios.current[n]?.focus();
    } else if (e.key === "Enter" || e.key === " ") {
      // A radio never submits: Return does nothing, Space only selects the focused row.
      e.preventDefault();
      if (e.key === " ") {
        const here = LEVELS[at];
        if (here) choose(here.level);
      }
    }
  };

  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(next, details) => {
        if (!next && details.reason === "escape-key" && !busy) onDismiss();
      }}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) onClosed?.();
      }}
    >
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="sq-scrim sq-pairing-scrim" />
        <AlertDialog.Viewport className="sq-pairing-viewport">
          <div className="sq-pairing-offset" aria-hidden="true" />
          <AlertDialog.Popup
            className="sq-glass sq-pairing"
            data-material="overlay"
            data-keyed={keyed ? "" : undefined}
            aria-label="Pairing request"
            aria-describedby={kind === "agent" ? `${id}-title ${id}-sub` : `${id}-title`}
            initialFocus={checkedRef}
            onKeyDown={() => setKeyed(true)}
          >
            <div className="sq-pairing-head">
              <span className="sq-pairing-tile" aria-hidden="true">
                {tileLetter(name)}
              </span>
              <div className="sq-pairing-heading">
                <h2 id={`${id}-title`} className="sq-pairing-title">
                  {name} wants to connect
                </h2>
                {kind === "agent" ? (
                  <p id={`${id}-sub`} className="sq-pairing-sub">
                    Through Squurl’s built-in MCP server, on this Mac
                  </p>
                ) : null}
              </div>
            </div>
            <div role="radiogroup" aria-label="What it can do" className="sq-pairing-levels">
              {LEVELS.map((l, i) => {
                const checked = l.level === level;
                return (
                  // biome-ignore lint/a11y/useSemanticElements: a whole row is the radio, and its keys are ours (Return never submits).
                  <button
                    key={l.level}
                    ref={(el) => {
                      radios.current[i] = el;
                      if (checked) checkedRef.current = el;
                    }}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    aria-labelledby={`${id}-${l.level}`}
                    aria-describedby={`${id}-${l.level}-desc`}
                    aria-disabled={busy || undefined}
                    tabIndex={checked ? 0 : -1}
                    className="sq-unbutton sq-pairing-level"
                    data-preview={previewRow?.level === l.level ? previewRow.state : undefined}
                    onClick={() => choose(l.level)}
                    onKeyDown={(e) => onRadioKey(e, i)}
                  >
                    <span className="sq-pairing-radio" aria-hidden="true" />
                    <span className="sq-pairing-level-text">
                      <span id={`${id}-${l.level}`} className="sq-pairing-level-name">
                        {l.name}
                      </span>
                      <span id={`${id}-${l.level}-desc`} className="sq-pairing-level-desc">
                        {l.desc}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="sq-pairing-note">
              Everything an agent does is logged and can be undone.
              <br />
              You can change or revoke this any time in Settings › Agents.
            </p>
            <div className="sq-pairing-actions">
              <Button
                variant="neutral"
                className="sq-pairing-decline"
                aria-disabled={busy || undefined}
                onClick={() => {
                  if (!busy && armed()) onDecline();
                }}
              >
                Don’t Allow
              </Button>
              <Button
                variant="ink"
                className="sq-pairing-allow"
                aria-disabled={busy || undefined}
                onClick={() => {
                  if (!busy && armed()) onAllow(level);
                }}
              >
                Allow
              </Button>
            </div>
          </AlertDialog.Popup>
        </AlertDialog.Viewport>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

function defaultNow(): number {
  return performance.now();
}
