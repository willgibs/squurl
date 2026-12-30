import type { ClientRecord, PairingRequestID } from "@squurl/api/types";
import {
  type ActionResult,
  boardsOf,
  type ClientsSnapshot,
  isAgentClient,
  levelOf,
  type PairingStore,
  PartialChangeError,
  removeDescriptions as removeAllDescriptions,
  setupText,
} from "@squurl/data";
import {
  type AgentAppView,
  type AgentRequestView,
  AgentsPage,
  type AgentsPageProps,
  cleanUntrustedText,
  RecentActivity,
  useToast,
} from "@squurl/ui";
import { type ReactElement, useMemo } from "react";
import type { HostServices } from "../../host.ts";
import type { useClients } from "../agentStores.ts";
import { errorText } from "../messages.ts";
import { usePairingSnapshot } from "../pairingStore.ts";
import { stopWatchingAll } from "../resetFollowUp.ts";
import { useDescribed } from "../useDescribed.ts";
import type { Feed } from "./ActivityPane.tsx";
import { type OnChanged, type PaneProps, useKeptFocus } from "./pane.tsx";

/**
 * It never answers a pairing request: "Review Request" asks the shell's pairing store to show that
 * request in the panel, the one consent surface. And it never shows a change of access as done
 * before the core confirms it.
 */
export function AgentsPane({
  client,
  host,
  open,
  heading,
  told,
  now,
  timeZone,
  clients: { store, snap },
  pairing,
  feed,
  onActivityStale,
  onAllActivity,
  onChanged,
  copyText,
  initialPanel,
}: PaneProps & {
  clients: ReturnType<typeof useClients>;
  pairing: PairingStore | null;
  feed: Feed;
  /** An app was renamed or removed: its lines in the activity read otherwise now. */
  onActivityStale: () => void;
  onAllActivity: () => void;
  onChanged: OnChanged | undefined;
  copyText: (text: string) => Promise<boolean>;
  initialPanel: AgentsPageProps["initialOpen"];
}): ReactElement {
  useKeptFocus({ open, heading });
  const toasts = useToast();
  const described = useDescribed(client, true);
  const pending = usePairingSnapshot(pairing)?.pending ?? snap?.pending ?? [];
  // Connect an app: the core's text, shown and copied as it is.
  const connect = useMemo(
    () => ({
      load: (app: Parameters<typeof setupText>[1]) => setupText(client, app),
      copy: copyText,
    }),
    [client, copyText],
  );
  const agents = (snap?.clients ?? []).filter(isAgentClient);
  const inState = (state: ClientRecord["state"]) =>
    agents.filter((c) => c.state === state).map((c) => view(c, snap, host.appIcon));
  const nameOf = (id: string) => {
    const c = snap?.clients.find((x) => x.id === id);
    return c ? cleanUntrustedText(c.name) || c.label : "the app";
  };
  const removeDescriptions = () => {
    const tell = ({ changed, activityIds }: ActionResult) => {
      const n = changed.toLocaleString("en-US");
      const title = `Removed ${n} ${changed === 1 ? "description" : "descriptions"}`;
      if (activityIds.length > 0) onChanged?.(activityIds, { title, onUndone: () => {} });
      else told.say("What is there you wrote yourself.");
    };
    removeAllDescriptions(client).then(tell, (e: unknown) => {
      if (e instanceof PartialChangeError) tell(e.done);
      told.failed("remove the descriptions")(e);
    });
  };
  return (
    <AgentsPage
      headingRef={heading}
      connect={connect}
      initialOpen={initialPanel}
      status={snap?.status ?? "loading"}
      errorMessage={snap?.error ? errorText(snap.error) : undefined}
      agentAccess={snap?.agentAccess ?? false}
      agentsPaused={snap?.agentsPaused ?? false}
      registryUnavailable={snap?.registryUnavailable ?? false}
      apps={inState("active")}
      revoked={inState("revoked")}
      requests={pending.map(
        (r): AgentRequestView => ({
          id: r.requestId,
          name: r.name,
          kind: r.kind,
          icon: r.app && host.appIcon?.(r.app),
          requestedAt: r.requestedAt,
        }),
      )}
      changing={snap?.changing ?? {}}
      notices={told.notices}
      onDismissNotice={told.dismiss}
      recentActivity={<RecentActivity {...feed} onShowAll={onAllActivity} />}
      descriptions={described ? { ...described, onRemoveAll: removeDescriptions } : undefined}
      {...(now === undefined ? {} : { now })}
      timeZone={timeZone}
      onRetry={() => void store?.refresh()}
      onAccessChange={(on) => {
        store?.setAgentAccess(on).catch(told.failed(on ? "turn on agents" : "turn off agents"));
      }}
      onResumeAll={() => {
        store?.setAgentsPaused(false).catch(told.failed("resume agents"));
      }}
      onLevelChange={(id, level) => {
        store
          ?.setLevel(id as ClientRecord["id"], level)
          .catch(told.failed(`change what ${nameOf(id)} can do`));
      }}
      onRevoke={(id) => {
        store?.revoke(id as ClientRecord["id"]).catch(told.failed(`revoke ${nameOf(id)}`));
      }}
      onRename={(id, name) => {
        // A session's header drops the pairing date once the names differ.
        store
          ?.rename(id as ClientRecord["id"], name)
          .then(onActivityStale, told.failed(`rename ${nameOf(id)}`));
      }}
      onResetRegistry={() => {
        store?.resetRegistry().then(
          // The folders' and the iPhone's clients went with the list: stop watching them, each on
          // its own (a refusal leaves that row and the page's notice).
          () => stopWatchingAll(client).then((refusals) => refusals.forEach(told.refused)),
          told.failed("reset paired apps"),
        );
      }}
      onRemove={(id) => {
        // The toast names the app as the dialog did (the page's "Unnamed app", not its label).
        const c = snap?.clients.find((x) => x.id === id);
        const shown = (c ? cleanUntrustedText(c.name) : "") || "Unnamed app";
        store?.remove(id as ClientRecord["id"]).then(
          () => {
            toasts.add({ title: `Removed ${shown}` });
            // Its activity leaves the feed: a removed app cannot be told from the app itself.
            onActivityStale();
          },
          told.failed(`remove ${nameOf(id)}`),
        );
      }}
      onPause={(id, paused) => {
        store
          ?.setPaused(id as ClientRecord["id"], paused)
          .catch(told.failed(`${paused ? "pause" : "resume"} ${nameOf(id)}`));
      }}
      onReview={(id) => {
        void pairing?.review(id as PairingRequestID);
      }}
    />
  );
}

function view(
  c: ClientRecord,
  snap: ClientsSnapshot | null,
  icon: HostServices["appIcon"],
): AgentAppView {
  return {
    change: snap?.changing.clients.get(c.id),
    id: c.id,
    name: c.name,
    kind: c.kind,
    icon: c.app && icon?.(c.app),
    level: levelOf(c.scopes),
    boards: boardsOf(c),
    state: c.state,
    paused: c.paused === true,
    pairedAt: c.createdAt,
    nameShared: c.nameShared === true,
    presence: snap?.working.has(c.id) ? "working" : c.sessions > 0 ? "connected" : "idle",
    lastUsedAt: c.lastSeenAt,
  };
}
