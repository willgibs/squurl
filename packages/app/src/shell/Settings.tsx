// Settings over the window, opened and closed with Cmd+, or by the host (its menu). Holds the
// Agents page, wired to the clients store. Nothing here opens while a consent prompt (the pairing
// panel, an alert dialog) is on screen; the panel itself still appears above Settings.
import type { ClientRecord } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { type ClientsSnapshot, ClientsStore, isAgentClient, levelOf } from "@squurl/data";
import { type AgentAppView, AgentsPage, cleanUntrustedText, SettingsSurface } from "@squurl/ui";
import {
  type ReactElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { HostServices, SettingsControls } from "../host.ts";

const noop = () => () => {};

/** A consent prompt (an alert dialog) is on screen: Settings neither opens nor closes. */
function consentPromptOpen(): boolean {
  return document.querySelector("[role='alertdialog']") !== null;
}

function message(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String(error.message);
  return String(error);
}

/** The clients store for a client while `active`, created in an effect so StrictMode gets a live one. */
export function useClients(
  client: CoreClient,
  active: boolean,
  workingMs?: number,
): { store: ClientsStore | null; snap: ClientsSnapshot | null } {
  const [store, setStore] = useState<ClientsStore | null>(null);
  useEffect(() => {
    if (!active) return;
    const s = new ClientsStore(client, workingMs === undefined ? {} : { workingMs });
    setStore(s);
    void s.start();
    return () => {
      s.dispose();
      setStore(null);
    };
  }, [client, active, workingMs]);
  // Read again when the window becomes active: another app may have paired meanwhile.
  useEffect(() => {
    if (!store) return;
    const again = () => {
      if (document.visibilityState === "visible") void store.refresh();
    };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [store]);
  const snap = useSyncExternalStore(
    store ? store.subscribe : noop,
    () => store?.getSnapshot() ?? null,
    () => store?.getSnapshot() ?? null,
  );
  return { store, snap };
}

function view(c: ClientRecord, working: ReadonlySet<string>): AgentAppView {
  return {
    id: c.id,
    name: c.name,
    kind: c.kind,
    level: levelOf(c.scopes),
    state: c.state,
    presence: working.has(c.id) ? "working" : c.sessions > 0 ? "connected" : "idle",
    lastUsedAt: c.lastSeenAt,
  };
}

export interface SettingsProps {
  client: CoreClient;
  host: HostServices;
  /** Shows a failure the app's usual way (a toast). */
  onError: (message: string) => void;
  /** Open from the start (stories and tests). */
  initialOpen?: boolean;
  /** Clock and time zone for "last used" (stories pin both). */
  now?: number;
  timeZone?: string;
  /** How long an app shows as working after its last action (stories hold it). */
  workingMs?: number;
}

export function Settings({
  client,
  host,
  onError,
  initialOpen = false,
  now,
  timeZone,
  workingMs,
}: SettingsProps): ReactElement | null {
  const [open, setOpen] = useState(initialOpen);
  // Mounted through the exit motion, so the page does not vanish while it fades.
  const [mounted, setMounted] = useState(initialOpen);
  const heading = useRef<HTMLHeadingElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const openRef = useRef(open);
  openRef.current = open;

  const show = useCallback(() => {
    if (openRef.current || consentPromptOpen()) return;
    const a = document.activeElement;
    returnTo.current = a instanceof HTMLElement && a !== document.body ? a : null;
    setMounted(true);
    setOpen(true);
  }, []);
  const hide = useCallback(() => {
    if (!openRef.current || consentPromptOpen()) return;
    setOpen(false);
  }, []);
  const controls = useMemo<SettingsControls>(
    () => ({
      open: show,
      close: hide,
      toggle: () => (openRef.current ? hide() : show()),
      isOpen: () => openRef.current,
    }),
    [show, hide],
  );

  // Cmd+, anywhere in the page, text fields included, as in every Mac app.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "," || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (e.repeat) return;
      controls.toggle();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [controls]);

  // The host's menu item calls the same controls.
  useEffect(() => host.connectSettings?.(controls), [host, controls]);

  const { store, snap } = useClients(client, mounted, workingMs);

  // Requests answered in the pairing panel above change the lists here; nothing announces that,
  // so read again whenever an alert dialog closes while Settings is open.
  useEffect(() => {
    if (!store || !open) return;
    let prompt = consentPromptOpen();
    const mo = new MutationObserver(() => {
      const now = consentPromptOpen();
      if (prompt && !now) void store.refresh();
      prompt = now;
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [store, open]);

  if (!mounted) return null;

  const fail = (what: string) => (e: unknown) => onError(`Could not ${what}: ${message(e)}`);
  const nameOf = (id: string) => {
    const c = snap?.clients.find((x) => x.id === id);
    return c ? cleanUntrustedText(c.name) || c.label : "the app";
  };
  const agents = (snap?.clients ?? []).filter(isAgentClient);
  const working = snap?.working ?? new Set<string>();

  return (
    <SettingsSurface
      open={open}
      onClose={hide}
      onClosed={() => setMounted(false)}
      initialFocus={heading}
      finalFocus={() => (returnTo.current?.isConnected ? returnTo.current : null)}
      settling={!snap || snap.status === "loading"}
    >
      <AgentsPage
        headingRef={heading}
        status={snap?.status ?? "loading"}
        errorMessage={snap?.error ? message(snap.error) : undefined}
        agentAccess={snap?.agentAccess ?? false}
        agentsPaused={snap?.agentsPaused ?? false}
        apps={agents.filter((c) => c.state === "active").map((c) => view(c, working))}
        revoked={agents.filter((c) => c.state === "revoked").map((c) => view(c, working))}
        requests={(snap?.pending ?? []).map((r) => ({
          id: r.requestId,
          name: r.name,
          kind: r.kind,
          requestedAt: r.requestedAt,
        }))}
        {...(now === undefined ? {} : { now })}
        timeZone={timeZone}
        onRetry={() => void store?.refresh()}
        onAccessChange={(on) => {
          store?.setAgentAccess(on).catch(fail(on ? "turn on agents" : "turn off agents"));
        }}
        onResumeAll={() => {
          store?.setAgentsPaused(false).catch(fail("resume agents"));
        }}
        onLevelChange={(id, level) => {
          store?.setLevel(id as ClientRecord["id"], level).catch(fail(`change ${nameOf(id)}`));
        }}
        onRevoke={(id) => {
          const name = nameOf(id);
          store?.revoke(id as ClientRecord["id"]).catch(fail(`revoke ${name}`));
        }}
        onAnswer={(id, answer) => {
          const r = snap?.pending.find((p) => p.requestId === id);
          const name = r ? cleanUntrustedText(r.name) || r.label : "the app";
          store?.answer(id, answer).catch(fail(`${answer.allow ? "allow" : "decline"} ${name}`));
        }}
      />
    </SettingsSurface>
  );
}
