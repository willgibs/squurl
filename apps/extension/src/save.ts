// The save flow, independent of Chrome: a `send` function stands in for the native port.
import {
  type After,
  type Asked,
  amended,
  type Places,
  placesFrom,
  withAnswer,
} from "./after-save.ts";
import { type CaptureFn, takePicture } from "./capture.ts";
import { type PageCamera, pagePicture } from "./page-picture.ts";
import {
  type BuildResult,
  buildCapture,
  buildPictures,
  buildSave,
  type Chosen,
  type ClickInfo,
  nextRequestId,
  type Picture,
  type SaveKind,
  STATUS_REQUEST,
} from "./request.ts";
import {
  appVersionFromStatus,
  type Connection,
  connectionFromFailure,
  connectionFromStatus,
  type FailReason,
  type State,
  stateFromSave,
  stateFromStatus,
  stateFromTransportError,
  statesFromSave,
  waitingFromStatus,
} from "./state.ts";

/** Sends one message to the native host and resolves with its first reply (unvalidated). */
export type Send = (message: unknown) => Promise<unknown>;

export const HOST_NAME = "com.squurl.host";

/**
 * Runs a task for a key unless one for that key is still running, reserved before the first
 * await, so a double click on Show in Squurl or Open Squurl sends one message.
 */
export function oneAtATime(): (key: string, task: () => Promise<void>) => Promise<void> {
  const busy = new Set<string>();
  return async (key, task) => {
    if (busy.has(key)) return;
    busy.add(key);
    try {
      await task();
    } finally {
      busy.delete(key);
    }
  };
}

/**
 * Asks the host to bring Squurl forward with an item shown (`show`) or to start it (`open`, only
 * on the person's click on Open Squurl). True only for the host's `ok: true`; never rejects.
 */
export async function askHost(
  send: Send,
  message: { host: "show"; item: string } | { host: "open" },
  timeoutMs: number = REPLY_TIMEOUT_MS,
): Promise<boolean> {
  try {
    const reply = await withTimeout(send, message, timeoutMs);
    return (
      typeof reply === "object" &&
      reply !== null &&
      (reply as Record<string, unknown>)["host"] === message.host &&
      (reply as Record<string, unknown>)["ok"] === true
    );
  } catch {
    return false;
  }
}

/**
 * How long to wait for the host. Chrome's `sendNativeMessage` has no timeout of its own, so a host
 * that hangs would otherwise leave the save unanswered. A late reply is ignored; if the host did
 * save after all, saving again is harmless (the core reports a duplicate).
 */
export const REPLY_TIMEOUT_MS = 30_000;
/** A video may take the app all of its own 30 seconds; its answer comes after them. */
export const VIDEO_TIMEOUT_MS = 45_000;

/** The collections of the library and where new saves go; nothing where the app gives no answer. */
export async function askPlaces(
  send: Send,
  timeoutMs: number = REPLY_TIMEOUT_MS,
): Promise<Places | undefined> {
  const request = { v: 1, id: nextRequestId(), command: "collections.list", params: {} };
  return placesFrom(await withTimeout(send, request, timeoutMs).catch(() => undefined));
}

/** One thing said of a save. Never rejects. */
export async function amendSave(
  send: Send,
  after: After,
  params: Asked,
  timeoutMs: number = REPLY_TIMEOUT_MS,
): Promise<After> {
  const request = { v: 1, id: nextRequestId(), command: "items.amendSave", params };
  const reply = await withTimeout(send, request, timeoutMs).catch(() => undefined);
  return withAnswer(after, params, amended(reply));
}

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
  kind: Exclude<SaveKind, "capture" | "whole">,
  info: ClickInfo,
  tabTitle: unknown,
  timeoutMs: number = kind === "video" ? VIDEO_TIMEOUT_MS : REPLY_TIMEOUT_MS,
): Promise<State> {
  const state = await sendBuilt(send, buildSave(kind, info, tabTitle), timeoutMs);
  // What a video plays from without being one is a playlist, whatever its address looked like.
  return kind === "video" && state.kind === "problem" && state.reason === "not_media"
    ? { kind: "problem", reason: "streams" }
    : state;
}

/**
 * Saves a page with a picture of what its tab shows, or without one when there is none to have.
 * `picture` is told the one that goes along. An address that cannot be saved is refused before any
 * picture is taken. Never rejects.
 */
export async function savePage(
  send: Send,
  camera: PageCamera,
  info: ClickInfo,
  tabTitle: unknown,
  picture: (taken: Picture) => Promise<void> = async () => {},
  timeoutMs: number = REPLY_TIMEOUT_MS,
  take: typeof pagePicture = pagePicture,
): Promise<State> {
  const plain = buildSave("page", info, tabTitle);
  if (!plain.ok) return sendBuilt(send, plain, timeoutMs);
  const taken = await take(info.pageUrl, camera);
  if (taken === undefined) return sendBuilt(send, plain, timeoutMs);
  await picture(taken).catch(() => undefined);
  const { id } = plain.request;
  return sendBuilt(send, buildSave("page", info, tabTitle, id, taken), timeoutMs);
}

/**
 * "Capture Visible Page": takes the picture, then sends it as any save is sent (the same
 * timeout, spool and reasons). `picture` is told the bytes once they are taken (the popup's small
 * picture is made from them). Never rejects.
 */
export async function saveCapture(
  send: Send,
  capture: CaptureFn,
  info: ClickInfo,
  tabTitle: unknown,
  picture: (taken: Picture) => Promise<void> = async () => {},
  timeoutMs: number = REPLY_TIMEOUT_MS,
  now: () => Date = () => new Date(),
): Promise<State> {
  const taken = await takePicture(capture);
  if (!taken.ok) {
    return {
      kind: "problem",
      reason: taken.reason === "refused" ? "capture_refused" : "capture_too_large",
    };
  }
  const built = buildCapture(taken.picture, info, tabTitle, now());
  await picture(taken.picture).catch(() => undefined);
  return sendBuilt(send, built, timeoutMs);
}

/** Sends the joined picture of a whole page, as any capture is sent. Never rejects. */
export function saveWhole(
  send: Send,
  taken: Picture,
  info: ClickInfo,
  tabTitle: unknown,
  at: Date,
  timeoutMs: number = REPLY_TIMEOUT_MS,
): Promise<State> {
  return sendBuilt(send, buildCapture(taken, info, tabTitle, at), timeoutMs);
}

async function sendBuilt(send: Send, built: BuildResult, timeoutMs: number): Promise<State> {
  if (!built.ok) return { kind: "problem", reason: built.reason };
  try {
    return stateFromSave(await withTimeout(send, built.request, timeoutMs), built.request.id);
  } catch (error) {
    return fromError(error);
  }
}

/** Pictures in one request: one row in Squurl's Activity, and one answer. */
export const TOGETHER = 10;
/** Requests on their way at once; the app fetches two pictures at a time for each. */
const AT_ONCE = 2;
/** The host gives a request up after 120 seconds and says so. */
export const PICTURES_TIMEOUT_MS = 125_000;
/** What holds for the next request as well: there is no use in sending it. */
const FOR_ALL = new Set<FailReason>([
  "not_installed",
  "not_paired",
  "revoked",
  "refused",
  "spool_full",
  "app_too_old",
  "extension_too_old",
]);

/**
 * Saves the pictures chosen in the wall, some at a time. `progress` is told what became of each so
 * far (undefined: nothing yet), and once `signal` is aborted no more are sent. Never rejects; what
 * was never sent stays undefined.
 */
export async function savePictures(
  send: Send,
  chosen: Chosen[],
  info: ClickInfo,
  tabTitle: unknown,
  {
    signal,
    progress = async () => {},
    timeoutMs = PICTURES_TIMEOUT_MS,
  }: {
    signal?: AbortSignal | undefined;
    progress?: (states: (State | undefined)[]) => Promise<void>;
    timeoutMs?: number | undefined;
  } = {},
): Promise<(State | undefined)[]> {
  const states = new Array<State | undefined>(chosen.length).fill(undefined);
  let next = 0;
  let all: State | undefined;
  const some = async () => {
    while (next < chosen.length && signal?.aborted !== true && all === undefined) {
      const from = next;
      const part = chosen.slice(from, from + TOGETHER);
      next += part.length;
      const built = buildPictures(part, info, tabTitle);
      let made: State[];
      if (!built.ok) made = part.map(() => ({ kind: "problem", reason: built.reason }));
      else {
        try {
          const reply = await withTimeout(send, built.request, timeoutMs);
          made = statesFromSave(reply, built.request.id, part.length);
        } catch (error) {
          made = part.map(() => fromError(error));
        }
      }
      states.splice(from, part.length, ...made);
      const [first] = made;
      if (first?.kind === "problem" && FOR_ALL.has(first.reason)) all = first;
      await progress([...states]).catch(() => undefined);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, some));
  return all === undefined ? states : states.map((state) => state ?? all);
}

/** One status question: what the badge shows and what the popup's header says. */
export async function askStatus(
  send: Send,
  timeoutMs: number = REPLY_TIMEOUT_MS,
): Promise<{
  state: State;
  connection: Connection;
  appVersion?: string | undefined;
  waiting?: number | undefined;
}> {
  try {
    const reply = await withTimeout(send, STATUS_REQUEST, timeoutMs);
    return {
      state: stateFromStatus(reply),
      connection: connectionFromStatus(reply),
      appVersion: appVersionFromStatus(reply),
      waiting: waitingFromStatus(reply),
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
