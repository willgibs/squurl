import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button } from "./Button.tsx";
import { Dialog, DialogClose, DialogContent } from "./Dialog.tsx";
import { SegmentedControl } from "./SegmentedControl.tsx";
import { cleanUntrustedText } from "./untrusted.ts";

// "Connect an app" (board R8-3 B): pick one of the four agent apps, see exactly the text the core
// gives for it (`clients.setupText`) and where it goes, and copy it. Squurl writes no other app's
// settings; the person pastes the text or runs the command, and the app then asks to connect.

/** The agent apps Settings can set up (the contract's `AgentAppSetup`). */
export type ConnectApp = "claude_desktop" | "claude_code" | "cursor" | "vscode";

/** What the core gives for one app: the text to copy and the helper it names. */
export interface SetupTextView {
  text: string;
  helperPath: string;
}

/** How long Copy reads "Copied". */
export const COPIED_MS = 2000;

const Path = ({ children }: { children: string }) => <b className="sq-connect-mono">{children}</b>;

/**
 * Where each app keeps the text, from docs/protocols/mcp.md ("Writing the agent app's config").
 * The board words Claude Desktop and Claude Code; Cursor and VS Code follow Claude Desktop's
 * "Add this to <file>." with their own files.
 */
const APPS: readonly { value: ConnectApp; label: string; where: ReactNode; after?: string }[] = [
  {
    value: "claude_desktop",
    label: "Claude Desktop",
    where: (
      <>
        Add this to <Path>~/Library/Application Support/Claude/claude_desktop_config.json</Path>,
        then quit and reopen Claude.
      </>
    ),
  },
  {
    value: "claude_code",
    label: "Claude Code",
    where: (
      <>
        Run this once in Terminal. It adds Squurl for your user, in <Path>~/.claude.json</Path>.
      </>
    ),
    after: "Now run it. Claude Code then asks to connect.",
  },
  {
    value: "cursor",
    label: "Cursor",
    where: (
      <>
        Add this to <Path>~/.cursor/mcp.json</Path>.
      </>
    ),
  },
  {
    value: "vscode",
    label: "VS Code",
    where: (
      <>
        Add this to <Path>~/.copilot/mcp-config.json</Path>.
      </>
    ),
  },
];

type Loaded = ({ state: "ready" } & SetupTextView) | { state: "failed"; message: string };
type Copy = "idle" | "copied" | "refused";

export interface ConnectAppPanelProps {
  open: boolean;
  /** Done or Escape. */
  onClose: () => void;
  /** The core's text for an app (`clients.setupText`), shown and copied exactly as given. */
  load: (app: ConnectApp) => Promise<SetupTextView>;
  /** Puts text on the clipboard; resolves false when the system refuses. */
  copy: (text: string) => Promise<boolean>;
  /** The button that opened the panel: focus goes back there. */
  opener: RefObject<HTMLElement | null>;
  /** Where focus goes when that button is gone (the page heading). */
  home?: RefObject<HTMLElement | null> | undefined;
  /** Stories: the app picked at first, and a copy state held still. */
  initialApp?: ConnectApp | undefined;
  initialCopy?: "copied" | "refused" | undefined;
}

function reason(e: unknown): string {
  const text = e && typeof e === "object" && "message" in e ? String(e.message) : String(e);
  return cleanUntrustedText(text, 200);
}

export function ConnectAppPanel({
  open,
  onClose,
  opener,
  home,
  ...body
}: ConnectAppPanelProps): ReactElement {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        nested
        title="Connect an app"
        className="sq-connect"
        description="Squurl doesn’t change other apps’ settings. Copy this into the app yourself."
        finalFocus={() => (opener.current?.isConnected ? opener.current : (home?.current ?? true))}
      >
        <ConnectBody {...body} />
      </DialogContent>
    </Dialog>
  );
}

/** The panel's content: mounted while the panel is open, so each opening starts afresh. */
function ConnectBody({
  load,
  copy,
  initialApp = "claude_desktop",
  initialCopy,
}: Pick<ConnectAppPanelProps, "load" | "copy" | "initialApp" | "initialCopy">): ReactElement {
  const [app, setApp] = useState<ConnectApp>(initialApp);
  const [texts, setTexts] = useState<Partial<Record<ConnectApp, Loaded>>>({});
  const [copied, setCopied] = useState<Copy>(initialCopy ?? "idle");
  const copying = useRef(false);
  const shown = texts[app];
  const ready = shown?.state === "ready" ? shown : undefined;
  // The helper is the same for every app: kept from any answer, so switching never flashes.
  const helperPath =
    ready?.helperPath ??
    Object.values(texts).find((t): t is Loaded & { state: "ready" } => t?.state === "ready")
      ?.helperPath ??
    "";
  // Settings passes a new function on each render; the read must not restart for that.
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    if (texts[app]) return;
    let live = true;
    loadRef.current(app).then(
      (r) => {
        if (live) setTexts((t) => ({ ...t, [app]: { state: "ready", ...r } }));
      },
      (e: unknown) => {
        if (live) setTexts((t) => ({ ...t, [app]: { state: "failed", message: reason(e) } }));
      },
    );
    return () => {
      live = false;
    };
  }, [app, texts]);

  // Focus starts on the app picked (the dialog puts it on the first segment): a few frames, as
  // the dialog moves focus in after it mounts.
  const apps = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let frames = 0;
    let raf = 0;
    // A key or a press in the panel before a frame comes is the person's own move: keep it.
    let touched = false;
    const touch = () => {
      touched = true;
    };
    const body = apps.current;
    body?.addEventListener("keydown", touch, { capture: true });
    body?.addEventListener("pointerdown", touch, { capture: true });
    const settle = () => {
      if (touched) return;
      const group = apps.current?.querySelector(".sq-connect-apps");
      const at = document.activeElement;
      // Once, when focus first lands in the group: later moves are the person's own.
      if (group && at && group.contains(at)) {
        if (at.getAttribute("aria-pressed") !== "true") {
          group.querySelector<HTMLElement>("[aria-pressed='true']")?.focus();
        }
        return;
      }
      if (++frames < 4) raf = requestAnimationFrame(settle);
    };
    raf = requestAnimationFrame(settle);
    return () => {
      cancelAnimationFrame(raf);
      body?.removeEventListener("keydown", touch, { capture: true });
      body?.removeEventListener("pointerdown", touch, { capture: true });
    };
  }, []);

  // "Copied" for 2 s, then Copy again. A state held by a story stays.
  useEffect(() => {
    if (copied !== "copied" || initialCopy === "copied") return;
    const timer = setTimeout(() => setCopied("idle"), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied, initialCopy]);

  const entry = APPS.find((a) => a.value === app) ?? APPS[0];
  return (
    <div ref={apps} className="sq-connect-body">
      {/* One scroll for the panel: a long text or path scrolls here; Done and Copy stay in view. */}
      <div className="sq-connect-scroll">
        <SegmentedControl
          label="App"
          className="sq-connect-apps"
          options={APPS.map((a) => ({ value: a.value, label: a.label }))}
          value={app}
          onValueChange={(next) => {
            setApp(next as ConnectApp);
            setCopied("idle");
            // A failed read is asked again when its app is picked again.
            setTexts((t) =>
              Object.fromEntries(Object.entries(t).filter(([, v]) => v?.state === "ready")),
            );
          }}
        />
        <p className="sq-connect-where">{entry?.where}</p>
        {shown?.state === "failed" ? (
          <div className="sq-agents-panel sq-agents-banner sq-connect-fault" role="alert">
            <span className="sq-agents-grow">
              Could not get the text for {entry?.label}. {shown.message}
            </span>
          </div>
        ) : (
          <pre className="sq-connect-code" data-loading={ready ? undefined : ""}>
            {ready?.text ?? ""}
          </pre>
        )}
        <p className="sq-connect-where" data-pending={helperPath ? undefined : ""}>
          It starts Squurl’s helper at{" "}
          <bdi className="sq-connect-mono sq-connect-ink">{helperPath}</bdi>. If you move Squurl,
          copy this again.
        </p>
        {copied === "refused" ? (
          <div className="sq-agents-panel sq-agents-banner sq-connect-fault" role="alert">
            <span className="sq-agents-grow">
              Could not copy. Select the text above and copy it yourself.
            </span>
          </div>
        ) : null}
      </div>
      <div className="sq-connect-foot">
        <span className="sq-agents-sub" role="status">
          {copied === "copied" ? (entry?.after ?? "") : ""}
        </span>
        <span className="sq-connect-actions">
          <DialogClose render={<Button variant="neutral">Done</Button>} />
          <Button
            variant="ink"
            className="sq-connect-copy"
            aria-disabled={ready ? undefined : true}
            onClick={() => {
              // Once per press: not again while a copy is on its way or Copy reads "Copied" (a
              // double click, a held Return).
              if (!ready || copying.current || copied === "copied") return;
              copying.current = true;
              copy(ready.text)
                .then(
                  (ok) => setCopied(ok ? "copied" : "refused"),
                  () => setCopied("refused"),
                )
                .finally(() => {
                  copying.current = false;
                });
            }}
          >
            {copied === "copied" ? "Copied" : "Copy"}
          </Button>
        </span>
      </div>
    </div>
  );
}
