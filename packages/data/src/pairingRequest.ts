// What a request to pair is and what it can be given: for the store of requests (pairing.ts), which comes
// after the first screen, and for the store of clients, which that screen reads.
import type { PairingRequest, Scope } from "@squurl/api/types";

/** What the panel offers. Each level includes the ones before it. */
export type PairingLevel = "read" | "add" | "organize";

/**
 * The scopes each level grants. Organize includes boards (`canvas`) since boards came; an app that
 * was given Organize before keeps what it was given until the person picks its level again.
 */
export function scopesFor(level: PairingLevel): Scope[] {
  if (level === "read") return ["read"];
  if (level === "add") return ["read", "add"];
  return ["read", "add", "organize", "canvas"];
}

/** A pairing request as the stores show it: `nameInUse` is always there (absent is false). */
export type PairingRequestView = PairingRequest & { nameInUse: boolean };

/** The waiting requests, oldest first; of the same time, in the service's order. */
export function requestViews(list: readonly PairingRequest[]): PairingRequestView[] {
  const at = (r: PairingRequest) => Date.parse(r.requestedAt) || 0;
  return [...list]
    .sort((a, b) => at(a) - at(b))
    .map((r) => ({ ...r, nameInUse: r.nameInUse ?? false }));
}
