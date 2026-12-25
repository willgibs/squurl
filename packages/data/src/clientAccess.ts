// What Settings › Agents says of an app and asks for it. The store of clients, which the first screen reads,
// is in clients.ts.
import type { AgentAppSetup, ClientRecord, ClientsSetupTextResult } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import type { PairingLevel } from "./pairingRequest.ts";

/** The access level a client's scopes amount to. Each level includes the ones before it. */
export function levelOf(scopes: readonly string[]): PairingLevel {
  if (scopes.includes("organize")) return "organize";
  if (scopes.includes("add")) return "add";
  return "read";
}

/**
 * What a client may do with boards. Nothing until the person has agreed to words that name
 * boards: consent is not widened behind anyone's back.
 */
export function boardsOf(
  client: Pick<ClientRecord, "boards" | "scopes">,
): "none" | "read" | "change" {
  if (!client.boards) return "none";
  return client.scopes.includes("canvas") ? "change" : "read";
}

/**
 * What "Connect an App" shows and copies for one agent app: the core's text and helper path,
 * exactly as `clients.setupText` gives them. An answer for another app than the one asked is
 * refused rather than shown.
 */
export async function setupText(
  client: CoreClient,
  setup: AgentAppSetup,
): Promise<Pick<ClientsSetupTextResult, "text" | "helperPath">> {
  const r = await client.call("clients.setupText", { setup });
  if (r.setup !== setup) throw new Error("The answer was for another app.");
  return { text: r.text, helperPath: r.helperPath };
}
