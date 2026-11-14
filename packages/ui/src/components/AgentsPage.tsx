import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { Lock, MoreHorizontal, Settings, Terminal, Trash2 } from "lucide-react";
import { type ReactElement, type RefObject, useId, useState } from "react";
import { AgentMark } from "./AgentMark.tsx";
import { Button, IconButton } from "./Button.tsx";
import { MenuContent, MenuItem, Menu as MenuRoot, MenuTrigger } from "./Menu.tsx";
import type { PairingLevel } from "./PairingPanel.tsx";
import { SegmentedControl } from "./SegmentedControl.tsx";
import { cleanUntrustedText, tileLetter } from "./untrusted.ts";
import { cx, Icon } from "./util.tsx";

// Settings → Agents, as boards Agents and R4-AgentSettings draw it, limited to what contract 0.2
// has a command for. Left out because no command backs them: per-app Pause and Resume, the
// revoked list's Remove, "Copy setup" for agent apps, the MCP server status and Recent activity
// (another lane). Every name an agent app chose is untrusted: cleaned, capped and shown as text.

/** One paired (or revoked) app, as the page shows it. */
export interface AgentAppView {
  id: string;
  /** The name the person confirmed; chosen by the app, so untrusted. */
  name: string;
  /** agent (through the MCP server) or cli (a command-line tool). */
  kind: string;
  level: PairingLevel;
  state: "active" | "revoked";
  /** connected: it has a session open. working: it ran a command in the last few seconds. */
  presence: "idle" | "connected" | "working";
  /** When it last made a request (ISO), if ever. */
  lastUsedAt?: string | undefined;
}

/** A pairing request no one has answered yet. */
export interface AgentRequestView {
  id: string;
  name: string;
  kind: string;
  requestedAt: string;
}

export interface AgentsPageProps {
  status: "loading" | "ready" | "error";
  /** Why the list could not be read (status error). */
  errorMessage?: string | undefined;
  agentAccess: boolean;
  agentsPaused: boolean;
  /** Active apps, oldest first. */
  apps: readonly AgentAppView[];
  revoked: readonly AgentAppView[];
  requests: readonly AgentRequestView[];
  onAccessChange: (on: boolean) => void;
  onResumeAll: () => void;
  onLevelChange: (id: string, level: PairingLevel) => void;
  onRevoke: (id: string) => void;
  onAnswer: (id: string, answer: { allow: true; level: PairingLevel } | { allow: false }) => void;
  onRetry?: () => void;
  /** The page heading, for initial focus. */
  headingRef?: RefObject<HTMLHeadingElement | null>;
  /** Clock and time zone for "last used"; stories pin both. */
  now?: number;
  timeZone?: string | undefined;
}

const LEVELS: readonly { value: PairingLevel; label: string }[] = [
  { value: "read", label: "Read" },
  { value: "add", label: "Add" },
  { value: "organize", label: "Organise" },
];

const levelName = (l: PairingLevel) => LEVELS.find((x) => x.value === l)?.label ?? "Read";

/** A name another program chose, ready to show: cleaned and capped, or a plain stand-in. */
function shownName(name: string): string {
  return cleanUntrustedText(name) || "Unnamed app";
}

export function AgentsPage(props: AgentsPageProps): ReactElement {
  const { status, agentAccess } = props;
  const id = useId();
  return (
    <section className="sq-agents" aria-labelledby={`${id}-title`}>
      <header className="sq-agents-header">
        <div className="sq-agents-intro">
          <h1 id={`${id}-title`} ref={props.headingRef} tabIndex={-1} className="sq-agents-title">
            Agents
          </h1>
          <p className="sq-agents-lede">
            Apps on this Mac can work with your library through Squurl’s built-in MCP server. You
            see every action while it happens, and you can undo it.
          </p>
        </div>
        {status === "ready" && agentAccess ? (
          <MasterSwitch on onChange={props.onAccessChange} />
        ) : null}
      </header>
      {status === "error" ? (
        <LoadFailed message={props.errorMessage} onRetry={props.onRetry} />
      ) : status === "loading" ? null : agentAccess ? (
        <AgentsOn {...props} />
      ) : (
        <AgentsOff onTurnOn={() => props.onAccessChange(true)} />
      )}
    </section>
  );
}

function MasterSwitch({
  on,
  onChange,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
}): ReactElement {
  const id = useId();
  return (
    <div className="sq-agents-panel sq-agents-master">
      <span className="sq-agents-stack">
        <span id={`${id}-label`} className="sq-agents-strong">
          Allow agents
        </span>
        <span id={`${id}-desc`} className="sq-agents-sub">
          Off disconnects every app at once
        </span>
      </span>
      <BaseSwitch.Root
        className="sq-unbutton sq-switch"
        render={<button type="button" />}
        nativeButton
        checked={on}
        onCheckedChange={(next: boolean) => onChange(next)}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-desc`}
      >
        <BaseSwitch.Thumb className="sq-switch-thumb" />
      </BaseSwitch.Root>
    </div>
  );
}

/** R4 state 1: what turning agents on means, and the one way to do it. */
function AgentsOff({ onTurnOn }: { onTurnOn: () => void }): ReactElement {
  return (
    <section className="sq-agents-panel sq-agents-off" aria-label="Agents are off">
      <span className="sq-agents-off-mark" aria-hidden="true">
        <AgentMark />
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
          <span className="sq-agents-sub">Read, Add or Organise</span>
        </li>
        <li>
          <span className="sq-agents-strong">Nothing is final</span>
          <span className="sq-agents-sub">Undo any change it makes</span>
        </li>
      </ul>
      <Button variant="ink" className="sq-agents-cta" onClick={onTurnOn}>
        Turn on agents
      </Button>
    </section>
  );
}

function AgentsOn(props: AgentsPageProps): ReactElement {
  const { apps, revoked, requests, agentsPaused } = props;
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
              Apps stay paired but can’t read or change anything until you resume.
            </span>
          </span>
          <Button variant="ink" onClick={props.onResumeAll}>
            Resume all
          </Button>
        </div>
      ) : null}
      {/* The right-hand column (Recent activity) belongs to another lane; its space is kept. */}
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
                  onAnswer={props.onAnswer}
                />
              ))}
            </Section>
          ) : null}
          <Section title="Paired apps">
            {apps.length === 0 ? (
              <div className="sq-agents-panel sq-agents-empty">
                <span className="sq-agents-strong">No apps yet</span>
                <span className="sq-agents-sub">
                  When an app on this Mac asks to connect, you answer here.
                </span>
              </div>
            ) : (
              <ul className="sq-agents-panel sq-agents-list">
                {apps.map((a) => (
                  <AppRow
                    key={a.id}
                    app={a}
                    paused={agentsPaused}
                    now={props.now}
                    timeZone={props.timeZone}
                    onLevelChange={props.onLevelChange}
                    onRevoke={props.onRevoke}
                  />
                ))}
              </ul>
            )}
          </Section>
          {revoked.length > 0 ? (
            <Section title="Revoked">
              <ul className="sq-agents-panel sq-agents-list">
                {revoked.map((a) => (
                  <li key={a.id} className="sq-agents-row" data-dimmed="">
                    <AppTile name={a.name} kind={a.kind} />
                    <span className="sq-agents-stack sq-agents-grow">
                      <AppName name={a.name} />
                      <span className="sq-agents-sub">It must ask again to reconnect.</span>
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
          <Section title="No agent can ever">
            <ul className="sq-agents-panel sq-agents-list sq-agents-rules">
              <li className="sq-agents-row">
                <Icon icon={Trash2} />
                <span className="sq-agents-grow">Delete anything permanently</span>
                <span className="sq-agents-sub">At any level</span>
              </li>
              <li className="sq-agents-row">
                <Icon icon={Lock} />
                <span className="sq-agents-grow">Change their own access or another app’s</span>
                <span className="sq-agents-sub">At any level</span>
              </li>
              <li className="sq-agents-row">
                <Icon icon={Settings} />
                <span className="sq-agents-grow">Change Squurl’s settings</span>
                <span className="sq-agents-sub">At any level</span>
              </li>
            </ul>
          </Section>
        </div>
      </div>
    </>
  );
}

function Section({ title, children }: { title: string; children: ReactElement | ReactElement[] }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="sq-agents-section">
      <h2 id={id} className="sq-agents-h2">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** The app's own icon is not in the contract: a letter tile, or the terminal glyph for a tool. */
function AppTile({ name, kind }: { name: string; kind: string }): ReactElement {
  return kind === "cli" ? (
    <span className="sq-agents-tile" data-kind="cli" aria-hidden="true">
      <Terminal size={16} strokeWidth={1.5} absoluteStrokeWidth focusable="false" />
    </span>
  ) : (
    <span className="sq-agents-tile" aria-hidden="true">
      {tileLetter(name)}
    </span>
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

function AppRow({
  app,
  paused,
  now,
  timeZone,
  onLevelChange,
  onRevoke,
}: {
  app: AgentAppView;
  paused: boolean;
  now: number | undefined;
  timeZone: string | undefined;
  onLevelChange: (id: string, level: PairingLevel) => void;
  onRevoke: (id: string) => void;
}): ReactElement {
  const name = shownName(app.name);
  const used = app.lastUsedAt ? lastUsed(app.lastUsedAt, now ?? Date.now(), timeZone) : null;
  // R4: "Organise · last used 21:42"; while everything is paused, "Paused".
  const sub = paused
    ? "Paused"
    : `${levelName(app.level)} · ${used ? `last used ${used}` : "not used yet"}`;
  return (
    <li className="sq-agents-row sq-agents-app" data-dimmed={paused ? "" : undefined}>
      <AppTile name={app.name} kind={app.kind} />
      <span className="sq-agents-stack sq-agents-grow">
        <span className="sq-agents-name-line">
          <AppName name={app.name} />
          {!paused && app.presence === "working" ? (
            <span className="sq-agents-presence" data-presence="working">
              <span className="sq-agents-dot" aria-hidden="true" />
              Working now
            </span>
          ) : !paused && app.presence === "connected" ? (
            <span className="sq-agents-presence">Connected</span>
          ) : null}
        </span>
        <span className="sq-agents-sub">{sub}</span>
      </span>
      <SegmentedControl
        className="sq-agents-levels"
        label={`${name}’s access`}
        options={LEVELS.map((l) => ({ value: l.value, label: l.label }))}
        value={app.level}
        onValueChange={(v) => onLevelChange(app.id, v as PairingLevel)}
      />
      <MenuRoot>
        <MenuTrigger
          render={
            <IconButton label={`More for ${name}`} size={28} tone="muted">
              <Icon icon={MoreHorizontal} size={14} />
            </IconButton>
          }
        />
        <MenuContent align="end">
          <MenuItem onClick={() => onRevoke(app.id)}>Revoke</MenuItem>
        </MenuContent>
      </MenuRoot>
    </li>
  );
}

/** R4 state 3: a request waiting in the list, least access preselected. */
function WaitingRequest({
  request,
  now = Date.now(),
  timeZone,
  onAnswer,
}: {
  request: AgentRequestView;
  now: number | undefined;
  timeZone: string | undefined;
  onAnswer: AgentsPageProps["onAnswer"];
}): ReactElement {
  const [level, setLevel] = useState<PairingLevel>("read");
  const name = shownName(request.name);
  return (
    <div className="sq-agents-panel sq-agents-request">
      <div className="sq-agents-request-head">
        <AppTile name={request.name} kind={request.kind} />
        <span className="sq-agents-stack sq-agents-grow">
          <span className="sq-agents-strong">
            <bdi className="sq-agents-name">{name}</bdi>
            <span className="sq-agents-suffix"> is asking to connect</span>
          </span>
          <span className="sq-agents-sub">{asked(request.requestedAt, now, timeZone)}</span>
        </span>
      </div>
      <div className="sq-agents-request-actions">
        <SegmentedControl
          label={`Access for ${name}`}
          options={LEVELS.map((l) => ({ value: l.value, label: l.label }))}
          value={level}
          onValueChange={(v) => setLevel(v as PairingLevel)}
        />
        <span className="sq-agents-buttons">
          <Button variant="neutral" onClick={() => onAnswer(request.id, { allow: false })}>
            Don’t Allow
          </Button>
          <Button variant="ink" onClick={() => onAnswer(request.id, { allow: true, level })}>
            Allow
          </Button>
        </span>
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
          Try again
        </Button>
      ) : null}
    </div>
  );
}

/** When a request was made: "Asked a moment ago" (R4), else as `lastUsed` puts it. */
function asked(iso: string, now: number, timeZone: string | undefined): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at) || now - at < 60_000) return "Asked a moment ago";
  const when = lastUsed(iso, now, timeZone);
  return /^\d/.test(when) && when.includes(":") ? `Asked at ${when}` : `Asked on ${when}`;
}

/**
 * When an app was last used, the way the boards write it: a time today ("21:42"), the weekday in
 * the last week ("Tuesday"), otherwise the date ("2 Nov").
 */
export function lastUsed(iso: string, now: number, timeZone?: string): string {
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "";
  const tz = timeZone ? { timeZone } : {};
  const day = (t: number) =>
    new Intl.DateTimeFormat("en-CA", { ...tz, dateStyle: "short" }).format(t);
  if (day(at) === day(now)) {
    return new Intl.DateTimeFormat("en-GB", {
      ...tz,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(at);
  }
  if (now - at < 6 * 86_400_000 && at <= now) {
    return new Intl.DateTimeFormat("en-GB", { ...tz, weekday: "long" }).format(at);
  }
  return new Intl.DateTimeFormat("en-GB", { ...tz, day: "numeric", month: "short" }).format(at);
}
