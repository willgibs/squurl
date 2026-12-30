import { Info, Lock, MoreHorizontal, Plus, Settings, Terminal, Trash2 } from "lucide-react";
import { type ReactElement, type ReactNode, type RefObject, useId, useRef, useState } from "react";
import { AgentMark } from "./AgentMark.tsx";
import { AppTile } from "./AppTile.tsx";
import { Button, IconButton } from "./Button.tsx";
import { type ConnectApp, ConnectAppPanel, type SetupTextView } from "./ConnectAppPanel.tsx";
import { Dialog, DialogClose, DialogContent } from "./Dialog.tsx";
import { MenuContent, MenuItem, Menu as MenuRoot, MenuTrigger } from "./Menu.tsx";
import { MenuSeparator } from "./MenuParts.tsx";
import type { PairingLevel } from "./PairingPanel.tsx";
import { SegmentedControl } from "./SegmentedControl.tsx";
import { Switch } from "./Switch.tsx";
import { cleanUntrustedText, tileLetter } from "./untrusted.ts";
import { cx, Icon } from "./util.tsx";
import { lastUsed, shortDate } from "./when.ts";

// Settings → Agents, as boards Agents and R4-AgentSettings draw it, with round 8's choices: one app
// paused from its menu with Resume on its row (R8-1 B), Remove on a revoked row (R8-2 A) and the
// panel for a list that cannot be read (R8-5 A). "Copy Setup" for agent apps is built
// (ConnectAppPanel.tsx). Left out for now: the MCP server status. Recent activity (R8-6 A)
// comes from the host (ActivityFeed.tsx). Every name an agent app chose is untrusted: cleaned,
// capped and shown as text.
//
// This page never answers a pairing request: a waiting request offers one action, which brings
// up the pairing panel (the asking file, Read preselected, the arming delay). And it never shows a
// change as done before the core confirms it: a change on its way shows as pending, and a refusal
// leaves the old state with a plain error that stays until dismissed.

/** One paired (or revoked) app, as the page shows it. */
export interface AgentAppView {
  id: string;
  /** The name the person confirmed; chosen by the app, so untrusted. */
  name: string;
  /** agent (through the MCP server) or cli (a command-line tool). */
  kind: string;
  /** Address of its own icon, where it is certain which app it is. Absent, its letter stands. */
  icon?: string | undefined;
  level: PairingLevel;
  /**
   * What it may do with boards, when that is not what its level gives: an app paired before the
   * levels named boards has none. The row says so, and its menu offers Allow Boards, which picks
   * the same level again.
   */
  boards?: "none" | "read" | "change" | undefined;
  state: "active" | "revoked";
  /** connected: it has a session open. working: it ran a command in the last few seconds. */
  presence: "idle" | "connected" | "working";
  /** When it last made a request (ISO), if ever. */
  lastUsedAt?: string | undefined;
  /** Paused on its own (R8-1), apart from the pause of every agent. */
  paused?: boolean | undefined;
  /** When it was paired (ISO). */
  pairedAt?: string | undefined;
  /**
   * Another active app's name reads the same (the core's `nameShared`): the row adds its pairing
   * date, the list says so, and the row's menu offers Rename… (board R13-2 A).
   */
  nameShared?: boolean | undefined;
  /** A change sent and not answered yet: the row shows it as pending, not as done. */
  change?:
    | { kind: "level"; level: PairingLevel }
    | { kind: "revoke" }
    | { kind: "pause"; paused: boolean }
    | { kind: "remove" }
    | { kind: "rename"; name: string }
    | undefined;
}

/** An error that stays on the page until the person dismisses it. */
export interface AgentsNotice {
  id: string;
  /** Plain text; anything from another program in it must already be cleaned. */
  text: string;
}

/** A pairing request no one has answered yet. */
export interface AgentRequestView {
  id: string;
  name: string;
  kind: string;
  /** As `AgentAppView.icon`. */
  icon?: string | undefined;
  requestedAt: string;
}

export interface AgentsPageProps {
  status: "loading" | "ready" | "error";
  /** Why the list could not be read (status error). */
  errorMessage?: string | undefined;
  agentAccess: boolean;
  agentsPaused: boolean;
  /** The core cannot read its list of paired apps: agents are off and nothing is listed (R8-5). */
  registryUnavailable?: boolean | undefined;
  /** Active apps, oldest first. */
  apps: readonly AgentAppView[];
  revoked: readonly AgentAppView[];
  requests: readonly AgentRequestView[];
  /** Agent access or the pause is being changed to this; shown as pending until confirmed. */
  changing?: {
    agentAccess?: boolean | undefined;
    agentsPaused?: boolean | undefined;
    /** The list of paired apps is being reset. */
    resetRegistry?: boolean | undefined;
  };
  /** Errors that stay until dismissed. */
  notices?: readonly AgentsNotice[];
  onDismissNotice?: (id: string) => void;
  onAccessChange: (on: boolean) => void;
  onResumeAll: () => void;
  onLevelChange: (id: string, level: PairingLevel) => void;
  onRevoke: (id: string) => void;
  /** Starts a new, empty list of paired apps, once the person confirmed it (R8-5). */
  onResetRegistry?: () => void;
  /** Removes a revoked app from the list, once the person confirmed it. */
  onRemove?: (id: string) => void;
  /** Pauses (true) or resumes (false) one app on its own. */
  onPause?: (id: string, paused: boolean) => void;
  /** Rename… (board R13-2 A): a name of the person's own, 1 to 120 characters, trimmed. */
  onRename?: ((id: string, name: string) => void) | undefined;
  /** Brings up the pairing panel for a waiting request. Settings never answers one itself. */
  onReview: (id: string) => void;
  onRetry?: () => void;
  /** The page heading: where focus starts, and where it goes when its control disappears. */
  headingRef?: RefObject<HTMLHeadingElement | null>;
  /**
   * "Connect an App" (R8-3 B): the core's setup text for an app (`clients.setupText`) and the copy
   * to the clipboard. Without it there is no "Connect an App" button.
   */
  connect?:
    | {
        load: (app: ConnectApp) => Promise<SetupTextView>;
        copy: (text: string) => Promise<boolean>;
      }
    | undefined;
  /** An overlay open from the start: an app's ··· menu (stories hold it open). */
  initialOpen?:
    | {
        menu?: string | undefined;
        remove?: string | undefined;
        /** The Rename dialog of this app. */
        rename?: string | undefined;
        reset?: boolean | undefined;
        /** The Connect an app panel, with this app picked and a copy state held. */
        connect?: { app: ConnectApp; copy?: "copied" | "refused" | undefined } | undefined;
      }
    | undefined;
  /** "Recent activity" (R8-6 A), shown in the right-hand column while agents are on. */
  recentActivity?: ReactNode;
  /**
   * How many pictures have a description, of how many there are, and how all that agents wrote are
   * taken away once the person confirmed it. Absent: no section, nor in a library without pictures.
   * What an app wrote outlasts it, so the section stays for as long as there are any, also with
   * agents off.
   */
  descriptions?: { written: number; pictures: number; onRemoveAll: () => void } | undefined;
  /** Clock and time zone for "last used"; stories pin both. */
  now?: number;
  timeZone?: string | undefined;
}

const LEVELS: readonly { value: PairingLevel; label: string }[] = [
  { value: "read", label: "Read" },
  { value: "add", label: "Add" },
  { value: "organize", label: "Organize" },
];

const levelName = (l: PairingLevel) => LEVELS.find((x) => x.value === l)?.label ?? "Read";

const BOARDS_RANK = { none: 0, read: 1, change: 2 } as const;
const boardsIn = (l: PairingLevel) => (l === "organize" ? "change" : "read");

/** Whether it may do less with boards than its level gives. */
const lacksBoards = (app: AgentAppView) =>
  app.boards !== undefined && BOARDS_RANK[app.boards] < BOARDS_RANK[boardsIn(app.level)];

/** Its level, and what it may do with boards where that is not what the level gives. */
function accessName(app: AgentAppView): string {
  const name = levelName(app.level);
  if (app.boards === undefined || app.boards === boardsIn(app.level)) return name;
  if (app.boards === "none") return `${name} without boards`;
  return app.boards === "read" ? `${name}, only sees boards` : `${name}, and changes boards`;
}

/** A name another program chose, ready to show: cleaned and capped, or a plain stand-in. */
function shownName(name: string): string {
  return cleanUntrustedText(name) || "Unnamed app";
}

export function AgentsPage(props: AgentsPageProps): ReactElement {
  const { status, agentAccess } = props;
  const changingAccess = props.changing?.agentAccess;
  const id = useId();
  return (
    <section className="sq-agents" aria-labelledby={`${id}-title`}>
      <header className="sq-agents-header">
        <div className="sq-agents-intro">
          <h1
            id={`${id}-title`}
            ref={props.headingRef}
            tabIndex={-1}
            className="sq-agents-title"
            data-sq-focus-home=""
          >
            Agents
          </h1>
          <p className="sq-agents-lede">
            Apps on this Mac can work with your library through Squurl’s built-in MCP server. You
            see every change as it happens. A change can be undone, and the Trash keeps things for
            30 days.
          </p>
        </div>
        {status === "ready" && props.registryUnavailable ? (
          <MasterSwitch on={false} unavailable turningOff={false} onChange={() => {}} />
        ) : status === "ready" && agentAccess ? (
          <MasterSwitch on turningOff={changingAccess === false} onChange={props.onAccessChange} />
        ) : null}
      </header>
      {(props.notices ?? []).map((n) => (
        <div key={n.id} className="sq-agents-panel sq-agents-banner" role="alert">
          <span className="sq-agents-grow">{n.text}</span>
          <Button variant="neutral" onClick={() => props.onDismissNotice?.(n.id)}>
            Dismiss
          </Button>
        </div>
      ))}
      {status === "error" ? (
        <LoadFailed message={props.errorMessage} onRetry={props.onRetry} />
      ) : status === "loading" ? null : props.registryUnavailable ? (
        <RegistryUnreadable
          resetting={props.changing?.resetRegistry === true}
          initialOpen={props.initialOpen?.reset === true}
          home={props.headingRef}
          onRetry={props.onRetry}
          onReset={props.onResetRegistry}
        />
      ) : agentAccess ? (
        <AgentsOn {...props} />
      ) : (
        <>
          <AgentsOff
            turningOn={changingAccess === true}
            onTurnOn={() => props.onAccessChange(true)}
          />
          {props.descriptions && props.descriptions.written > 0 ? (
            <Descriptions {...props.descriptions} canAsk={false} home={props.headingRef} />
          ) : null}
        </>
      )}
    </section>
  );
}

function MasterSwitch({
  on,
  unavailable = false,
  turningOff,
  onChange,
}: {
  on: boolean;
  /** R8-5: off and disabled while the list of paired apps cannot be read. */
  unavailable?: boolean;
  /** Sent and not confirmed: the switch stays on (agents can still connect) and says so. */
  turningOff: boolean;
  onChange: (on: boolean) => void;
}): ReactElement {
  const id = useId();
  return (
    <div className="sq-agents-panel sq-agents-master">
      <span className="sq-agents-stack">
        <span id={`${id}-label`} className="sq-agents-strong">
          Allow agents
        </span>
        <span id={`${id}-desc`} className="sq-agents-sub" aria-live="polite">
          {unavailable
            ? "Cannot be turned on right now"
            : turningOff
              ? "Turning off…"
              : "Off disconnects every app at once"}
        </span>
      </span>
      <Switch
        checked={on}
        disabled={unavailable}
        busy={turningOff}
        aria-busy={turningOff || undefined}
        onCheckedChange={onChange}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-desc`}
      />
    </div>
  );
}

/** R4 state 1: what turning agents on means, and the one way to do it. */
function AgentsOff({
  turningOn,
  onTurnOn,
}: {
  turningOn: boolean;
  onTurnOn: () => void;
}): ReactElement {
  return (
    <section className="sq-agents-panel sq-agents-off" aria-label="Agents are off">
      <span className="sq-agents-off-mark" aria-hidden="true">
        <AgentMark size={40} />
      </span>
      <div className="sq-agents-off-text">
        <p className="sq-agents-off-title">Agents are off</p>
        <p className="sq-agents-lede">
          Turn them on to let apps on this Mac work with your library.
        </p>
      </div>
      <ul className="sq-agents-points">
        <li>
          <span className="sq-agents-strong">Each app asks once</span>
          <span className="sq-agents-sub">You answer here in Squurl</span>
        </li>
        <li>
          <span className="sq-agents-strong">You set its access</span>
          <span className="sq-agents-sub">Read, Add or Organize</span>
        </li>
        <li>
          <span className="sq-agents-strong">Every change is listed</span>
          <span className="sq-agents-sub">And most can be undone</span>
        </li>
      </ul>
      {/* aria-disabled, not disabled: a disabled button would drop keyboard focus. */}
      <Button
        variant="ink"
        className="sq-agents-cta"
        aria-disabled={turningOn || undefined}
        aria-busy={turningOn || undefined}
        onClick={() => {
          if (!turningOn) onTurnOn();
        }}
      >
        {turningOn ? "Turning on…" : "Turn On Agents"}
      </Button>
    </section>
  );
}

function AgentsOn(props: AgentsPageProps): ReactElement {
  const { apps, revoked, requests, agentsPaused } = props;
  const resuming = props.changing?.agentsPaused === false;
  // The revoked app whose Remove asks for confirmation (R8-2 A): there is no undo.
  const [removing, setRemoving] = useState<string | null>(props.initialOpen?.remove ?? null);
  const asked = revoked.find((a) => a.id === removing);
  // The Remove button that asked: Cancel returns focus there (WebKit does not focus a clicked button).
  const opener = useRef<HTMLElement | null>(null);
  // Rename… (board R13-2 A): the app being renamed, and the menu button that asked.
  const [renaming, setRenaming] = useState<string | null>(props.initialOpen?.rename ?? null);
  const renameOpener = useRef<HTMLElement | null>(null);
  const twins = sharedNames(apps);
  // Connect an app (R8-3 B): the button that opened the panel gets focus back.
  const held = props.initialOpen?.connect;
  const [connecting, setConnecting] = useState(held !== undefined);
  const connectOpener = useRef<HTMLElement | null>(null);
  const connectButton = (variant: "neutral" | "ink") =>
    props.connect ? (
      <Button
        variant={variant}
        {...(variant === "neutral"
          ? { size: "sm" as const, icon: <Icon icon={Plus} size={12} /> }
          : {})}
        onClick={(e) => {
          connectOpener.current = e.currentTarget;
          setConnecting(true);
        }}
        // A Return held on Done closes the panel and repeats here once focus is back: the repeats
        // must not open it again.
        onKeyDown={(e) => {
          if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
        }}
      >
        Connect an App
      </Button>
    ) : undefined;
  return (
    <>
      {agentsPaused ? (
        <div className="sq-agents-panel sq-agents-banner" role="status">
          <span className="sq-agents-banner-icon" aria-hidden="true">
            <svg width="12" height="12" viewBox="0 0 12 12" focusable="false" aria-hidden="true">
              <rect x="2.5" y="1.5" width="2.5" height="9" rx="1" fill="currentColor" />
              <rect x="7" y="1.5" width="2.5" height="9" rx="1" fill="currentColor" />
            </svg>
          </span>
          <span className="sq-agents-stack sq-agents-grow">
            <span className="sq-agents-strong">All agents are paused</span>
            <span className="sq-agents-sub">
              Apps stay paired but cannot read or change anything until you resume.
            </span>
          </span>
          <Button
            variant="ink"
            aria-disabled={resuming || undefined}
            aria-busy={resuming || undefined}
            onClick={() => {
              if (!resuming) props.onResumeAll();
            }}
          >
            {resuming ? "Resuming…" : "Resume All"}
          </Button>
        </div>
      ) : null}
      <div className="sq-agents-columns">
        <div className="sq-agents-column">
          {requests.length > 0 ? (
            <Section title="Waiting for you">
              {requests.map((r) => (
                <WaitingRequest
                  key={r.id}
                  request={r}
                  now={props.now}
                  timeZone={props.timeZone}
                  onReview={props.onReview}
                />
              ))}
            </Section>
          ) : null}
          {/* The empty state carries the button as its one action, so the heading does not. */}
          <Section
            title="Paired apps"
            action={apps.length > 0 ? connectButton("neutral") : undefined}
          >
            {apps.length === 0 ? (
              <div className="sq-agents-panel sq-agents-empty">
                <span className="sq-agents-strong">No apps yet</span>
                {props.connect ? (
                  <>
                    <span className="sq-agents-sub">
                      Connect an app, and it asks you here before it can do anything.
                    </span>
                    {connectButton("ink")}
                  </>
                ) : (
                  <span className="sq-agents-sub">
                    When an app on this Mac asks to connect, you answer here.
                  </span>
                )}
              </div>
            ) : (
              <PairedList twins={twins}>
                {apps.map((a) => (
                  <AppRow
                    key={a.id}
                    app={a}
                    paused={agentsPaused}
                    now={props.now}
                    timeZone={props.timeZone}
                    onLevelChange={props.onLevelChange}
                    onRevoke={props.onRevoke}
                    onPause={props.onPause}
                    onRename={
                      props.onRename
                        ? (button) => {
                            renameOpener.current = button;
                            setRenaming(a.id);
                          }
                        : undefined
                    }
                    menuOpen={props.initialOpen?.menu === a.id}
                  />
                ))}
              </PairedList>
            )}
            {apps.length > 0 && !agentsPaused ? (
              <p className="sq-agents-sub sq-agents-say">
                An app can ask what you have selected or open. Tell your agent: “Make the header
                like the ones I have selected.”
              </p>
            ) : null}
          </Section>
          {revoked.length > 0 ? (
            <Section title="Revoked">
              <ul className="sq-agents-panel sq-agents-list">
                {revoked.map((a) => (
                  <RevokedRow
                    key={a.id}
                    app={a}
                    onRemove={(button) => {
                      opener.current = button;
                      setRemoving(a.id);
                    }}
                  />
                ))}
              </ul>
            </Section>
          ) : null}
          <RemoveConfirmation
            app={asked}
            home={props.headingRef}
            opener={opener}
            onCancel={() => setRemoving(null)}
            onRemove={(id) => {
              setRemoving(null);
              props.onRemove?.(id);
            }}
          />
          <RenameDialog
            app={apps.find((a) => a.id === renaming)}
            timeZone={props.timeZone}
            home={props.headingRef}
            opener={renameOpener}
            onCancel={() => setRenaming(null)}
            onRename={(id, name) => {
              setRenaming(null);
              props.onRename?.(id, name);
            }}
          />
          {props.connect ? (
            <ConnectAppPanel
              open={connecting}
              onClose={() => setConnecting(false)}
              load={props.connect.load}
              copy={props.connect.copy}
              opener={connectOpener}
              home={props.headingRef}
              initialApp={held?.app}
              initialCopy={held?.copy}
            />
          ) : null}
          {props.descriptions && hasDescriptions(props.descriptions, apps.length > 0) ? (
            <Descriptions
              {...props.descriptions}
              canAsk={apps.length > 0}
              home={props.headingRef}
            />
          ) : null}
          <NeverRules />
        </div>
        {props.recentActivity ? (
          <div className="sq-agents-column">{props.recentActivity}</div>
        ) : null}
      </div>
    </>
  );
}

/** So many pictures an agent is asked for at a time, which take it about so long. */
const AT_A_TIME = 1000;
const MINUTES = 15;

/** Whether there is anything to say of descriptions: some, or an app that can write the first. */
export const hasDescriptions = (
  of: { written: number; pictures: number },
  canAsk: boolean,
): boolean => of.written > 0 || (canAsk && of.pictures > 0);

/** What to ask an agent for, and what that takes, with so many pictures left. */
export function askFor(left: number, some: boolean): { ask: string; takes: string } {
  const allowance = "It uses your agent’s allowance.";
  if (left >= AT_A_TIME) {
    const count = AT_A_TIME.toLocaleString("en-US");
    return {
      ask: `Describe my ${some ? "next" : "newest"} ${count} pictures.`,
      takes: `About ${MINUTES} minutes for ${count} pictures. ${allowance}`,
    };
  }
  const minutes = Math.round((left * MINUTES) / AT_A_TIME);
  const time = minutes > 0 ? `About ${minutes} minute${minutes === 1 ? "" : "s"}. ` : "";
  return {
    ask: some ? "Describe the rest of my pictures." : "Describe my pictures.",
    takes: time + allowance,
  };
}

/** What descriptions are for and how to ask for them; once there are some, how far they are. */
function Descriptions({
  written,
  pictures,
  onRemoveAll,
  canAsk,
  home,
}: NonNullable<AgentsPageProps["descriptions"]> & {
  /** There is an app to ask for more. */
  canAsk: boolean;
  home: RefObject<HTMLHeadingElement | null> | undefined;
}): ReactElement {
  const [asking, setAsking] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  // The button goes with the last description, and focus would go with it.
  const removing = useRef(false);
  const some = written > 0;
  const all = some && written >= pictures;
  const n = (count: number) => count.toLocaleString("en-US");
  const { ask, takes } = askFor(pictures - written, some);
  return (
    <Section
      title="Descriptions"
      action={
        some ? (
          <Button ref={opener} variant="neutral" size="sm" onClick={() => setAsking(true)}>
            Remove All…
          </Button>
        ) : undefined
      }
    >
      <div className="sq-agents-panel sq-agents-described">
        <p className="sq-agents-strong">
          {all
            ? "Every picture has one"
            : some
              ? `${n(written)} of ${n(pictures)} pictures have one`
              : "Find a picture by what you remember of it"}
        </p>
        <p className="sq-agents-sub">
          {!canAsk
            ? "A search reads them, and VoiceOver says them."
            : all
              ? "A search reads them, and VoiceOver says them. For what you add from now on, ask your agent again."
              : some
                ? `A search reads them, and VoiceOver says them. To go on, ask your agent: “${ask}”`
                : `An app that can organize can say in a sentence what each picture shows. A search reads it, and VoiceOver says it. Ask your agent: “${ask}”`}
        </p>
        {all || !canAsk ? null : <p className="sq-agents-sub">{takes}</p>}
      </div>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent
          nested
          title="Remove all descriptions?"
          className="sq-agents-confirm"
          finalFocus={() => {
            const to = removing.current ? null : opener.current;
            removing.current = false;
            return to ?? home?.current ?? true;
          }}
          description="What agents wrote goes. What people wrote stays."
          actions={
            <>
              <DialogClose render={<Button variant="neutral">Cancel</Button>} />
              <Button
                variant="ink"
                onClick={() => {
                  removing.current = true;
                  setAsking(false);
                  onRemoveAll();
                }}
              >
                Remove
              </Button>
            </>
          }
        >
          <p className="sq-agents-confirm-note">You can undo this.</p>
        </DialogContent>
      </Dialog>
    </Section>
  );
}

/** What no agent can do at any level: fixed, and shown in every state but "Agents are off". */
function NeverRules(): ReactElement {
  return (
    <Section title="No agent can ever">
      <ul className="sq-agents-panel sq-agents-list sq-agents-rules">
        <li className="sq-agents-row">
          <Icon icon={Trash2} />
          <span className="sq-agents-grow">Delete anything forever</span>
        </li>
        <li className="sq-agents-row">
          <Icon icon={Lock} />
          <span className="sq-agents-grow">Change their own access or another app’s</span>
        </li>
        <li className="sq-agents-row">
          <Icon icon={Settings} />
          <span className="sq-agents-grow">Change Squurl’s settings</span>
        </li>
      </ul>
    </Section>
  );
}

/**
 * R8-5 A: one panel in place of the lists when the core cannot read its list of paired apps. Try
 * again reads it again; Reset asks first (no undo; Cancel is the default button) and afterwards
 * the page is the ordinary "Agents are off" state.
 */
function RegistryUnreadable({
  resetting,
  initialOpen,
  home,
  onRetry,
  onReset,
}: {
  resetting: boolean;
  initialOpen: boolean;
  home: RefObject<HTMLHeadingElement | null> | undefined;
  onRetry: (() => void) | undefined;
  onReset: (() => void) | undefined;
}): ReactElement {
  const [asking, setAsking] = useState(initialOpen);
  // Reset, the panel goes (its button with it), so focus goes to the heading; cancelled, back to
  // the Reset button (WebKit does not focus a clicked button, so it is named here).
  const reset = useRef(false);
  const resetButton = useRef<HTMLButtonElement | null>(null);
  const id = useId();
  return (
    <div className="sq-agents-columns">
      <div className="sq-agents-column">
        <section className="sq-agents-panel sq-agents-fault" role="status" aria-labelledby={id}>
          <span className="sq-agents-fault-icon" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 16 16" focusable="false" aria-hidden="true">
              <path d="M3 4h10M3 8h6M3 12h4" />
              <path d="M11 10l3 3M14 10l-3 3" />
            </svg>
          </span>
          <h2 id={id} className="sq-agents-fault-title">
            Squurl cannot read its list of paired apps
          </h2>
          <p className="sq-agents-fault-text">
            Agents are off until it can, and no app can connect or ask to. Your library and Inbox
            are not affected.
          </p>
          <p className="sq-agents-fault-text">
            If trying again does not help, reset the list. Every app will need to ask again.
          </p>
          <span className="sq-agents-fault-actions">
            <Button variant="ink" onClick={() => onRetry?.()}>
              Try Again
            </Button>
            {/* aria-disabled, not disabled: a disabled button would drop keyboard focus. */}
            <Button
              ref={resetButton}
              variant="neutral"
              aria-disabled={resetting || undefined}
              aria-busy={resetting || undefined}
              onClick={() => {
                if (!resetting) setAsking(true);
              }}
            >
              {resetting ? "Resetting…" : "Reset Paired Apps…"}
            </Button>
          </span>
        </section>
        <NeverRules />
      </div>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent
          nested
          title="Reset paired apps?"
          finalFocus={() => {
            const gone = reset.current || !resetButton.current?.isConnected;
            reset.current = false;
            return gone ? (home?.current ?? true) : (resetButton.current ?? true);
          }}
          description="Every app is unpaired and any waiting request is canceled. Agent access turns off; when you turn it back on, each app asks to connect again. Watched folders and your iPhone stop saving until you add them again on the Capture page."
          actions={
            <>
              <DialogClose render={<Button variant="neutral">Cancel</Button>} />
              <Button
                variant="ink"
                onClick={() => {
                  // Once only: a second click while the dialog fades out sends nothing.
                  if (!asking) return;
                  reset.current = true;
                  setAsking(false);
                  onReset?.();
                }}
              >
                Reset
              </Button>
            </>
          }
        >
          <p className="sq-dialog-description">
            The unreadable list is kept aside on this Mac, not deleted.
          </p>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Section({
  title,
  action,
  children,
}: {
  title: string;
  /** A button at the right of the heading. */
  action?: ReactElement | undefined;
  children: ReactNode;
}) {
  const id = useId();
  const heading = (
    <h2 id={id} className="sq-agents-h2">
      {title}
    </h2>
  );
  return (
    <section aria-labelledby={id} className="sq-agents-section">
      {action ? (
        <div className="sq-agents-h2-row">
          {heading}
          {action}
        </div>
      ) : (
        heading
      )}
      {children}
    </section>
  );
}

/** The app's own icon or its letter, or the terminal glyph for a tool. */
function AgentTile({ app }: { app: AgentAppView | AgentRequestView }): ReactElement {
  return app.kind === "cli" ? (
    <AppTile className="sq-agents-tile" kind="cli">
      <Terminal size={16} strokeWidth={1.5} absoluteStrokeWidth focusable="false" />
    </AppTile>
  ) : (
    <AppTile className="sq-agents-tile" icon={app.icon}>
      {tileLetter(app.name)}
    </AppTile>
  );
}

function AppName({ name, id }: { name: string; id?: string }): ReactElement {
  // bdi: a right-to-left name cannot reorder the words around it.
  return (
    <bdi id={id} className="sq-agents-name">
      {shownName(name)}
    </bdi>
  );
}

/** The names that more than one active app shares, as the core flags them: each name and how many. */
export function sharedNames(apps: readonly AgentAppView[]): { name: string; count: number }[] {
  const groups = new Map<string, { name: string; count: number }>();
  for (const a of apps) {
    if (!a.nameShared || a.state !== "active") continue;
    // As the core compares names (`nameInUse`): as shown, NFKC, spaces collapsed, each code point
    // lower-cased on its own, NFKC again; so the rows it flagged group as it grouped them.
    const nfkc = cleanUntrustedText(a.name, 1000).normalize("NFKC").replace(/\s+/gu, " ").trim();
    const key = Array.from(nfkc, (c) => c.toLowerCase())
      .join("")
      .normalize("NFKC");
    const g = groups.get(key);
    if (g) g.count++;
    else groups.set(key, { name: a.name, count: 1 });
  }
  return [...groups.values()].filter((g) => g.count > 1);
}

/** "Two apps are named Claude Code. …", "3 apps are named …" (board R13-2 A); the name apart. */
export function twinsLine(count: number): [string, string] {
  return [
    `${count === 2 ? "Two" : count.toLocaleString("en-US")} apps are named `,
    ". Rename one from its menu to tell them apart.",
  ];
}

/**
 * Paired apps' panel: the rows and, while names are shared, one line under them for each name
 * (board R13-2 A). The rows keep one parent as the lines come and go, so focus stays in a row.
 */
function PairedList({
  twins,
  children,
}: {
  twins: readonly { name: string; count: number }[];
  children: ReactNode;
}): ReactElement {
  return (
    <div className="sq-agents-panel">
      <ul className="sq-agents-list">{children}</ul>
      {twins.map((t) => {
        const [before, after] = twinsLine(t.count);
        return (
          <p key={t.name} className="sq-agents-twins">
            <Icon icon={Info} size={14} />
            <span>
              {before}
              <bdi>{shownName(t.name)}</bdi>
              {after}
            </span>
          </p>
        );
      })}
    </div>
  );
}

/**
 * Rename… (board R13-2 A, w7): a name of the person's own, kept by Squurl; the app is not told.
 * The field opens holding the current name; Rename is off while the field is empty after trimming.
 * The list shows the new name once the core confirms. Cancel gives focus back to the row's menu
 * button; renamed, there too (the row stays), or to the heading if the row went meanwhile.
 */
function RenameDialog({
  app,
  timeZone,
  home,
  opener,
  onCancel,
  onRename,
}: {
  app: AgentAppView | undefined;
  timeZone: string | undefined;
  home: RefObject<HTMLHeadingElement | null> | undefined;
  opener: RefObject<HTMLElement | null>;
  onCancel: () => void;
  onRename: (id: string, name: string) => void;
}): ReactElement {
  // Kept while the dialog fades out, so its title never reads "Rename this ".
  const last = useRef<AgentAppView | undefined>(undefined);
  if (app) last.current = app;
  const shown = last.current ? shownName(last.current.name) : "";
  const [text, setText] = useState("");
  const [forId, setForId] = useState<string | null>(null);
  if (app && forId !== app.id) {
    // A dialog opened for an app: the field holds its name as the page shows it, uncut.
    setForId(app.id);
    setText(cleanUntrustedText(app.name, RENAME_MAX));
  }
  const field = useRef<HTMLInputElement>(null);
  const name = text.trim();
  const ok = name.length > 0;
  const hintId = useId();
  const send = () => {
    if (!app || !ok) return;
    onRename(app.id, name);
  };
  const paired = last.current?.pairedAt ? shortDate(last.current.pairedAt, timeZone) : "";
  const level = last.current ? levelName(last.current.level) : "";
  return (
    <Dialog
      open={app !== undefined}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent
        nested
        title={`Rename this ${shown}`}
        className="sq-agents-confirm sq-agents-rename"
        initialFocus={field}
        finalFocus={() => {
          setForId(null);
          return opener.current?.isConnected ? opener.current : (home?.current ?? true);
        }}
        description="The new name shows on this page, in the activity list and while the app works. The app is not told."
        actions={
          <>
            <DialogClose render={<Button variant="neutral">Cancel</Button>} />
            <Button variant="ink" disabled={!ok} onClick={send}>
              Rename
            </Button>
          </>
        }
      >
        <div className="sq-agents-rename-body">
          <input
            ref={field}
            className="sq-agents-rename-field"
            aria-label="Name"
            aria-describedby={hintId}
            value={text}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setText([...e.target.value].slice(0, RENAME_MAX).join(""))}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (!e.repeat) send();
              }
            }}
          />
          <p id={hintId} className="sq-agents-rename-hint">
            {paired ? `Paired ${paired} · ${level}` : level}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The longest name `clients.update` takes (`ClientName`, in characters). */
const RENAME_MAX = 120;

/**
 * A paired app's sub line. R4: "Organize · last used 9:42 PM"; while everything is paused,
 * "Paused". R8-1: an app paused on its own says what it gets back, and that Resume all leaves it
 * paused (the core keeps the two pauses apart). A change on its way says what it will do; the state
 * shown stays the confirmed one (a rename on its way says nothing). Board R13-2 A: while another
 * app's name reads the same, when it was paired, and "used" for "last used".
 */
export function appSubLine(
  app: AgentAppView,
  everyPaused: boolean,
  now: number,
  timeZone?: string,
  locale?: string,
): string {
  const change = app.change?.kind === "rename" ? undefined : app.change;
  const used = app.lastUsedAt ? lastUsed(app.lastUsedAt, now, timeZone, locale) : null;
  const paired = app.nameShared && app.pairedAt ? shortDate(app.pairedAt, timeZone, locale) : "";
  if (change) {
    return change.kind === "revoke"
      ? "Revoking…"
      : change.kind === "pause"
        ? change.paused
          ? "Pausing…"
          : "Resuming…"
        : change.kind === "level"
          ? change.level === app.level
            ? "Allowing boards…"
            : `Changing to ${levelName(change.level)}…`
          : "Removing…";
  }
  if (app.paused === true) {
    return everyPaused
      ? "Paused by you · stays paused after Resume All"
      : `Paused by you · ${accessName(app)} when resumed`;
  }
  if (everyPaused) return "Paused";
  const when = used ? `${paired ? "used" : "last used"} ${used}` : "not used yet";
  const level = accessName(app);
  return paired ? `${level} · paired ${paired} · ${when}` : `${level} · ${when}`;
}

function AppRow({
  app,
  paused,
  now,
  timeZone,
  onLevelChange,
  onRevoke,
  onPause,
  onRename,
  menuOpen,
}: {
  app: AgentAppView;
  /** Every agent is paused. */
  paused: boolean;
  now: number | undefined;
  timeZone: string | undefined;
  onLevelChange: (id: string, level: PairingLevel) => void;
  onRevoke: (id: string) => void;
  onPause: ((id: string, paused: boolean) => void) | undefined;
  /** Opens Rename… for this row; the menu's button is where focus goes back. */
  onRename: ((button: HTMLElement | null) => void) | undefined;
  menuOpen: boolean;
}): ReactElement {
  const more = useRef<HTMLButtonElement | null>(null);
  const name = shownName(app.name);
  // A rename on its way shows nothing: the row keeps its confirmed name and words. Its controls
  // still wait, as for any change on its way (the store would drop a second change meanwhile).
  const change = app.change?.kind === "rename" ? undefined : app.change;
  const busy = app.change !== undefined;
  const own = app.paused === true;
  const quiet = paused || own;
  const sub = appSubLine(app, paused, now ?? Date.now(), timeZone);
  const resuming = change?.kind === "pause" && !change.paused;
  return (
    <li
      className="sq-agents-row sq-agents-app"
      data-dimmed={quiet ? "" : undefined}
      aria-busy={change ? true : undefined}
    >
      <AgentTile app={app} />
      <span className="sq-agents-stack sq-agents-grow">
        <span className="sq-agents-name-line">
          <AppName name={app.name} />
          {!quiet && app.presence === "working" ? (
            <span className="sq-agents-presence" data-presence="working">
              <span className="sq-agents-dot" aria-hidden="true" />
              Working now
            </span>
          ) : !quiet && app.presence === "connected" ? (
            <span className="sq-agents-presence">Connected</span>
          ) : null}
        </span>
        <span className="sq-agents-sub" aria-live="polite">
          {sub}
        </span>
      </span>
      {own ? (
        // R8-1 B: on a paused row Resume takes the access control's place. aria-disabled, not
        // disabled, while it is on its way, so keyboard focus stays on it.
        <Button
          variant="neutral"
          size="sm"
          className="sq-agents-resume"
          icon={<PlayGlyph />}
          aria-label={`Resume ${name}`}
          aria-disabled={busy || undefined}
          aria-busy={resuming || undefined}
          onClick={() => {
            if (!busy) onPause?.(app.id, false);
          }}
        >
          Resume
        </Button>
      ) : (
        <SegmentedControl
          className="sq-agents-levels"
          label={`${name}’s access`}
          options={LEVELS.map((l) => ({ value: l.value, label: l.label }))}
          value={app.level}
          onValueChange={(v) => {
            // The level it has, chosen again, is Allow Boards, which only the menu says.
            if (!busy && v !== app.level) onLevelChange(app.id, v as PairingLevel);
          }}
        />
      )}
      <MenuRoot {...(menuOpen ? { defaultOpen: true } : {})}>
        <MenuTrigger
          render={
            <IconButton ref={more} label={`More for ${name}`} size={28} tone="muted">
              <Icon icon={MoreHorizontal} size={14} />
            </IconButton>
          }
        />
        {/* R8-1 B draws "Revoke <app>…"; Revoke asks nothing, so no ellipsis. */}
        <MenuContent align="end" className="sq-agents-menu">
          {app.nameShared && onRename ? (
            <>
              <MenuItem
                disabled={busy}
                onClick={() => {
                  if (!busy) onRename(more.current);
                }}
              >
                Rename…
              </MenuItem>
              <MenuSeparator />
            </>
          ) : null}
          {lacksBoards(app) && !own ? (
            <>
              <MenuItem
                disabled={busy}
                onClick={() => {
                  if (!busy) onLevelChange(app.id, app.level);
                }}
              >
                Allow Boards
              </MenuItem>
              <MenuSeparator />
            </>
          ) : null}
          {own ? null : (
            <>
              <MenuItem
                disabled={busy}
                onClick={() => {
                  if (!busy) onPause?.(app.id, true);
                }}
              >
                Pause <bdi>{name}</bdi>
              </MenuItem>
              <MenuSeparator />
            </>
          )}
          <MenuItem
            disabled={busy}
            onClick={() => {
              if (!busy) onRevoke(app.id);
            }}
          >
            Revoke <bdi>{name}</bdi>
          </MenuItem>
        </MenuContent>
      </MenuRoot>
    </li>
  );
}

/**
 * A revoked app (R4, R8-2 A): kept so a person sees what happened, with a neutral Remove. The
 * board's "Revoked <date>" is left out: the contract does not record when an app was revoked.
 */
function RevokedRow({
  app,
  onRemove,
}: {
  app: AgentAppView;
  onRemove: (button: HTMLElement) => void;
}): ReactElement {
  const name = shownName(app.name);
  const removing = app.change?.kind === "remove";
  return (
    <li className="sq-agents-row" data-dimmed="" aria-busy={removing || undefined}>
      <AgentTile app={app} />
      <span className="sq-agents-stack sq-agents-grow">
        <AppName name={app.name} />
        <span className="sq-agents-sub" aria-live="polite">
          {removing ? "Removing…" : "It must ask again to reconnect."}
        </span>
      </span>
      <Button
        variant="neutral"
        size="sm"
        className="sq-agents-remove"
        aria-label={`Remove ${name}`}
        aria-disabled={removing || undefined}
        onClick={(event) => {
          if (!removing) onRemove(event.currentTarget);
        }}
      >
        Remove
      </Button>
    </li>
  );
}

/**
 * R8-2 A: Remove asks first. Cancel is the default button (it takes focus, so Return cancels);
 * Return removes only from the Remove button itself; Escape cancels.
 */
function RemoveConfirmation({
  app,
  home,
  opener,
  onCancel,
  onRemove,
}: {
  app: AgentAppView | undefined;
  home: RefObject<HTMLHeadingElement | null> | undefined;
  opener: RefObject<HTMLElement | null>;
  onCancel: () => void;
  onRemove: (id: string) => void;
}): ReactElement {
  // Kept while the dialog fades out after the app went, so its title never reads "Remove ?".
  const last = useRef<AgentAppView | undefined>(undefined);
  if (app) last.current = app;
  const name = last.current ? shownName(last.current.name) : "";
  // Cancelled, focus goes back to the row's Remove; removed (here or elsewhere), the row goes, so
  // to the heading.
  const removed = useRef(false);
  return (
    <Dialog
      open={app !== undefined}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent
        nested
        title={`Remove ${name}?`}
        className="sq-agents-confirm"
        finalFocus={() => {
          const gone = removed.current || !opener.current?.isConnected;
          removed.current = false;
          return gone ? (home?.current ?? true) : (opener.current ?? true);
        }}
        description={`${name} leaves this list. What it did stays in Activity under its name. If it asks to connect again, you answer it as a new app.`}
        actions={
          <>
            <DialogClose render={<Button variant="neutral">Cancel</Button>} />
            <Button
              variant="ink"
              onClick={() => {
                if (!app) return;
                removed.current = true;
                onRemove(app.id);
              }}
            >
              Remove
            </Button>
          </>
        }
      >
        <p className="sq-agents-confirm-note">This cannot be undone.</p>
      </DialogContent>
    </Dialog>
  );
}

/** R8-1: the play glyph on Resume. */
function PlayGlyph(): ReactElement {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" focusable="false" aria-hidden="true">
      <path d="M2.5 1.2v7.6L8.6 5z" fill="currentColor" />
    </svg>
  );
}

/**
 * R4 state 3, changed by the owner's rule of one consent surface: a request waiting in the list
 * shows that it waits and offers one action, which brings up the pairing panel for it. Nothing
 * here can allow or decline. UNDRAWN: the button's wording and place.
 */
function WaitingRequest({
  request,
  now = Date.now(),
  timeZone,
  onReview,
}: {
  request: AgentRequestView;
  now: number | undefined;
  timeZone: string | undefined;
  onReview: (id: string) => void;
}): ReactElement {
  const name = shownName(request.name);
  return (
    <div className="sq-agents-panel sq-agents-request">
      <div className="sq-agents-request-head">
        <AgentTile app={request} />
        <span className="sq-agents-stack sq-agents-grow">
          <span className="sq-agents-strong">
            <bdi className="sq-agents-name">{name}</bdi> is asking to connect
          </span>
          <span className="sq-agents-sub">{asked(request.requestedAt, now, timeZone)}</span>
        </span>
        <Button
          variant="neutral"
          className="sq-agents-review"
          aria-label={`Review Request from ${name}`}
          onClick={() => onReview(request.id)}
        >
          Review Request
        </Button>
      </div>
    </div>
  );
}

function LoadFailed({
  message,
  onRetry,
}: {
  message: string | undefined;
  onRetry: (() => void) | undefined;
}): ReactElement {
  return (
    <div className="sq-agents-panel sq-agents-empty" role="alert">
      <span className="sq-agents-strong">Agent settings could not be read</span>
      {message ? <span className="sq-agents-sub">{cleanUntrustedText(message, 200)}</span> : null}
      {onRetry ? (
        <Button variant="neutral" className={cx("sq-agents-retry")} onClick={onRetry}>
          Try Again
        </Button>
      ) : null}
    </div>
  );
}

/** When a request was made: "Asked just now" (R4), else as `lastUsed` puts it. */
function asked(iso: string, now: number, timeZone: string | undefined): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at) || now - at < 60_000) return "Asked just now";
  const when = lastUsed(iso, now, timeZone);
  return /^\d/.test(when) && when.includes(":") ? `Asked at ${when}` : `Asked on ${when}`;
}
