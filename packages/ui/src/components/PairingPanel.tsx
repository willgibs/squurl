import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Info, Terminal } from "lucide-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type RefObject,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { AppTile } from "./AppTile.tsx";
import { Button } from "./Button.tsx";
import { holdTabInside } from "./Dialog.tsx";
import { displayPath, middleTruncatePath } from "./path.ts";
import { cleanUntrustedText, tileLetter } from "./untrusted.ts";

/** What a paired app may do. Each level includes the ones before it. */
export type PairingLevel = "read" | "add" | "organize";

// Copy exactly as drawn on board R4-Pairing, option B (recipes §15).
const LEVELS: readonly { level: PairingLevel; name: string; desc: string }[] = [
  { level: "read", name: "Read", desc: "See items, collections, tags and boards" },
  { level: "add", name: "Add", desc: "Also save new items to your Inbox" },
  {
    level: "organize",
    name: "Organize",
    desc: "Also tag, file, describe, arrange boards and move to Trash",
  },
];

/** Neither button takes input for this long after the panel appears. */
export const PAIRING_ARM_MS = 500;

export interface PairingPanelProps {
  open: boolean;
  /** The name the requesting program declared. Untrusted: cleaned and capped here. */
  appName: string;
  /** Who is asking: an agent (through the MCP server) or a command-line tool. */
  kind?: string;
  /**
   * The file that is asking (the request's `executablePath`), as the service resolved it.
   * Untrusted like the name. Missing or unusable: "Unknown file" is shown in its place.
   */
  path?: string | null;
  /** Address of its own icon, where it is certain which app it is. Absent, its letter stands. */
  icon?: string | undefined;
  /**
   * An active app already has a name that reads the same (the request's `nameInUse`): one ink
   * line under the caption says so (board R8-4 A).
   */
  nameInUse?: boolean;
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
 * Starts the arming clock when the popup itself mounts, so the delay counts from the moment the
 * panel can be seen and pressed (Base UI may mount the popup a frame after the root), and again
 * whenever the request changes or the panel opens again.
 */
function ArmClock({
  at,
  now,
  open,
  requestKey,
}: {
  at: RefObject<number>;
  now: () => number;
  open: boolean;
  requestKey: string | undefined;
}): null {
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-arms per request and per opening.
  useLayoutEffect(() => {
    // Closing (the exit motion) disarms; opening again, even mid-exit, starts afresh.
    at.current = open ? now() : Number.POSITIVE_INFINITY;
    return () => {
      at.current = Number.POSITIVE_INFINITY;
    };
  }, [open, requestKey]);
  return null;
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
  path,
  icon,
  nameInUse = false,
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

  // When the popup mounted; +Infinity while it is not mounted, so nothing is armed early.
  const openedAt = useRef(Number.POSITIVE_INFINITY);
  // Where focus was when the panel opened. If that control is gone when it closes (Settings drops
  // the "Review Request" button once the request is answered), focus goes to the dialog
  // underneath (its `data-sq-focus-home`) rather than to the page body.
  const before = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const a = document.activeElement;
    before.current = a instanceof HTMLElement && a !== document.body ? a : null;
  }, [open]);
  const finalFocus = (): HTMLElement | boolean => {
    const prev = before.current;
    if (prev?.isConnected) return prev;
    return document.querySelector<HTMLElement>("[data-sq-modal] [data-sq-focus-home]") ?? true;
  };
  // A press under way when the panel opens or its request changes began before this request
  // was shown: it never answers.
  const pointerArmed = useRef<boolean | null>(null);
  const keyArmed = useRef<boolean | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: resets per panel.
  useLayoutEffect(() => {
    setKeyed(false);
    if (pointerArmed.current !== null) pointerArmed.current = false;
    if (keyArmed.current !== null) keyArmed.current = false;
  }, [open, requestKey]);
  const armed = () => now() - openedAt.current >= armMs;
  // Whether the press that will end in a click began while armed: a pointer or key press that
  // started during the first 500 ms (or before the panel appeared) never answers, even when it
  // is released later. Pointer and keys are kept apart, and a click is judged by its own kind
  // (`detail` is above 0 for a pointer click, 0 for one from the keyboard or assistive
  // technology), so a press abandoned off the button never decides a later click of the other
  // kind. null when no press of that kind was seen: a pointer click without one never answers;
  // assistive technology clicks directly.
  const onPressPointer = () => {
    pointerArmed.current = armed();
  };
  const onPressKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if ((e.key === "Enter" || e.key === " ") && !e.repeat) keyArmed.current = armed();
    // A held key repeats: never let a repeat answer.
    if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
  };
  // A key press that left the button (focus moved on, or the window went inactive) never
  // answers, even when focus comes back before the key is let go (WebKit still clicks then).
  // Marked false, not cleared: null would let that click pass as assistive technology's.
  const onPressBlur = () => {
    if (keyArmed.current !== null) keyArmed.current = false;
  };
  // A press is accepted only while the panel is open, armed, not busy, and begun while armed.
  const accept = (e: MouseEvent<HTMLButtonElement>): boolean => {
    const pointer = e.detail > 0;
    const began = pointer ? pointerArmed.current : keyArmed.current;
    pointerArmed.current = null;
    keyArmed.current = null;
    if (!open || busy || !armed()) return false;
    if (began === false) return false;
    if (began === null && pointer) return false;
    return true;
  };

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
            aria-labelledby={`${id}-title`}
            aria-describedby={`${id}-sub ${id}-origin ${id}-note`}
            initialFocus={checkedRef}
            ref={holdTabInside}
            finalFocus={finalFocus}
            onKeyDown={() => setKeyed(true)}
          >
            <ArmClock at={openedAt} now={now} open={open} requestKey={requestKey} />
            <div className="sq-pairing-header">
              <div className="sq-pairing-head">
                {kind === "cli" ? (
                  <AppTile className="sq-pairing-tile" kind="cli">
                    <Terminal size={22} strokeWidth={2} absoluteStrokeWidth focusable="false" />
                  </AppTile>
                ) : (
                  <AppTile className="sq-pairing-tile" icon={icon}>
                    {tileLetter(name)}
                  </AppTile>
                )}
                <div className="sq-pairing-heading">
                  <h2 id={`${id}-title`} className="sq-pairing-title">
                    {/* bdi: a right-to-left name cannot reorder the words around it. */}
                    <bdi>{name}</bdi> wants to connect
                  </h2>
                  <p id={`${id}-sub`} className="sq-pairing-sub">
                    {kind === "cli"
                      ? "A command-line tool on this Mac"
                      : "Through Squurl’s built-in MCP server, on this Mac"}
                  </p>
                </div>
              </div>
              <PairingOrigin id={`${id}-origin`} path={path} inUseName={nameInUse ? name : null} />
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
            <p id={`${id}-note`} className="sq-pairing-note">
              Every change an agent makes is logged and can be undone, and the Trash keeps things
              for 30 days.
              <br />
              You can change or revoke this any time in Settings › Agents.
            </p>
            <div className="sq-pairing-actions">
              <Button
                variant="neutral"
                className="sq-pairing-decline"
                aria-disabled={busy || undefined}
                onPointerDown={onPressPointer}
                onKeyDown={onPressKey}
                onBlur={onPressBlur}
                onClick={(e) => {
                  if (accept(e)) onDecline();
                }}
              >
                Don’t Allow
              </Button>
              <Button
                variant="ink"
                className="sq-pairing-allow"
                aria-disabled={busy || undefined}
                onPointerDown={onPressPointer}
                onKeyDown={onPressKey}
                onBlur={onPressBlur}
                onClick={(e) => {
                  if (accept(e)) onAllow(level);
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

/** Shown in the path's place when the request carries no usable path. */
export const PAIRING_UNKNOWN_FILE = "Unknown file";

/**
 * The file that is asking (recipes §15a): its path in monospace, cut in the middle to fit, and a
 * fixed caption. The path is plain, selectable text; the full path is its tooltip and what
 * assistive technology reads.
 */
function PairingOrigin({
  id,
  path,
  inUseName,
}: {
  id: string;
  path: string | null | undefined;
  /** The cleaned name, when an active app already has it; null draws no line. */
  inUseName: string | null;
}) {
  const full = displayPath(path);
  const ref = useRef<HTMLParagraphElement | null>(null);
  const [shown, setShown] = useState(full);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !full) {
      setShown(full);
      return;
    }
    const measure = () => {
      const width = el.clientWidth;
      const ctx = document.createElement("canvas").getContext("2d");
      if (!ctx || width <= 0) {
        setShown(full);
        return;
      }
      ctx.font = getComputedStyle(el).font;
      setShown(middleTruncatePath(full, (t) => ctx.measureText(t).width <= width));
    };
    measure();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    let live = true;
    void document.fonts?.ready.then(() => {
      if (live) measure();
    });
    return () => {
      live = false;
      ro?.disconnect();
    };
  }, [full]);

  return (
    <div id={id} className="sq-pairing-origin">
      {full ? (
        <p ref={ref} className="sq-pairing-path" title={full} dir="ltr">
          <span aria-hidden="true">{shown}</span>
          <span className="sq-visually-hidden">{full}</span>
        </p>
      ) : (
        <p className="sq-pairing-path" data-unknown="">
          {PAIRING_UNKNOWN_FILE}
        </p>
      )}
      <p className="sq-pairing-origin-note">
        Apps choose their own names. This is the file asking.
      </p>
      {inUseName !== null ? (
        <p className="sq-pairing-in-use" role="note">
          <Info
            size={14}
            strokeWidth={1.3}
            absoluteStrokeWidth
            focusable="false"
            aria-hidden="true"
          />
          <span>
            An app named <bdi>{inUseName}</bdi> is already paired. If you did not just add it again,
            choose Don’t Allow.
          </span>
        </p>
      ) : null}
    </div>
  );
}

function defaultNow(): number {
  return performance.now();
}
