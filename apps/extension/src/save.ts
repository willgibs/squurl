// The save flow, independent of Chrome: a `send` function stands in for the native port.
import { buildSave, type ClickInfo, type SaveKind, STATUS_REQUEST } from "./request.ts";
import {
  appVersionFromStatus,
  type Connection,
  connectionFromFailure,
  connectionFromStatus,
  type State,
  stateFromSave,
  stateFromStatus,
  stateFromTransportError,
} from "./state.ts";

/** Sends one message to the native host and resolves with its first reply (unvalidated). */
export type Send = (message: unknown) => Promise<unknown>;

export const HOST_NAME = "com.squurl.host";

/**
 * How long to wait for the host. Chrome's `sendNativeMessage` has no timeout of its own, so a host
 * that hangs would otherwise leave the save unanswered. A late reply is ignored; if the host did
 * save after all, saving again is harmless (the core reports a duplicate).
 */
export const REPLY_TIMEOUT_MS = 30_000;

/**
 * `send`, with the extension's own version added to every message it carries (`extensionVersion`,
 * native-host.md "Versions"), so the app can tell an extension too old for it.
 */
export function withExtensionVersion(send: Send, version: string): Send {
  return (message) =>
    send(
      typeof message === "object" && message !== null && !Array.isArray(message)
        ? { ...message, extensionVersion: version }
        : message,
    );
}

class Timeout extends Error {}

function withTimeout(send: Send, message: unknown, ms: number): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Timeout()), ms);
  });
  // `send` may also throw synchronously; Promise.resolve().then turns that into a rejection.
  const reply = Promise.resolve().then(() => send(message));
  return Promise.race([reply, timeout]).finally(() => clearTimeout(timer));
}

function fromError(error: unknown): State {
  return error instanceof Timeout
    ? { kind: "problem", reason: "timeout" }
    : stateFromTransportError(error);
}

/** Never rejects: every outcome, including a missing, crashed or silent host, is a State. */
export async function save(
  send: Send,
  kind: SaveKind,
  info: ClickInfo,
  tabTitle: unknown,
  timeoutMs: number = REPLY_TIMEOUT_MS,
): Promise<State> {
  const built = buildSave(kind, info, tabTitle);
  if (!built.ok) return { kind: "problem", reason: built.reason };
  try {
    return stateFromSave(await withTimeout(send, built.request, timeoutMs), built.request.id);
  } catch (error) {
    return fromError(error);
  }
}

/** One status question: what the badge shows and what the popup's header says. */
export async function askStatus(
  send: Send,
  timeoutMs: number = REPLY_TIMEOUT_MS,
): Promise<{ state: State; connection: Connection; appVersion?: string | undefined }> {
  try {
    const reply = await withTimeout(send, STATUS_REQUEST, timeoutMs);
    return {
      state: stateFromStatus(reply),
      connection: connectionFromStatus(reply),
      appVersion: appVersionFromStatus(reply),
    };
  } catch (error) {
    const state = fromError(error);
    return { state, connection: connectionFromFailure(state) };
  }
}

export async function checkStatus(
  send: Send,
  timeoutMs: number = REPLY_TIMEOUT_MS,
): Promise<State> {
  return (await askStatus(send, timeoutMs)).state;
}
