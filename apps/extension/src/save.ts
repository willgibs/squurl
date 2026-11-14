// The save flow, independent of Chrome: a `send` function stands in for the native port.
import { buildSave, type ClickInfo, type SaveKind, STATUS_REQUEST } from "./request.ts";
import { type State, stateFromSave, stateFromStatus, stateFromTransportError } from "./state.ts";

/** Sends one message to the native host and resolves with its first reply (unvalidated). */
export type Send = (message: unknown) => Promise<unknown>;

export const HOST_NAME = "com.squurl.host";

export async function save(
  send: Send,
  kind: SaveKind,
  info: ClickInfo,
  tabTitle: unknown,
): Promise<State> {
  const built = buildSave(kind, info, tabTitle);
  if (!built.ok) return { kind: "failed", reason: built.reason };
  try {
    return stateFromSave(await send(built.request), built.request.id);
  } catch (error) {
    return stateFromTransportError(error);
  }
}

export async function checkStatus(send: Send): Promise<State> {
  try {
    return stateFromStatus(await send(STATUS_REQUEST));
  } catch (error) {
    return stateFromTransportError(error);
  }
}
