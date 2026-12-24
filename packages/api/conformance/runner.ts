// The conformance runner: plays scenarios (scenarios/*.yaml, format in README.md) against an
// adapter and reports every step that did not match. Adapters: in-process (the mock core, any
// CoreHandler) and stdio (the real core over newline-delimited JSON).
import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import type {
  BrowserId,
  ClientKind,
  RequestEnvelope,
  ResponseEnvelope,
  Scope,
  Event as WireEvent,
} from "../generated/types.gen.ts";
import { commandsByName } from "../src/commands.ts";
import { ApiError } from "../src/envelope.ts";
import { Event } from "../src/events.ts";
import { loadTextPairs, textPairSteps } from "./text-pairs.ts";

export interface ClientSpec {
  name?: string;
  kind?: ClientKind;
  scopes?: Scope[];
  /** The client's label. Default: the client's key (socket) or derived from its name (mock). */
  label?: string;
  /**
   * paired (default): set up and active. unpaired: connected without a valid token. pending:
   * unpaired, and has asked to pair with its kind, name and scopes. Needs the service layer.
   */
  state?: "paired" | "unpaired" | "pending";
  /**
   * Not connected when the scenario opens: a `connect` step connects it later, in its `state`,
   * as a program started after the earlier steps would. Needs the service layer.
   */
  later?: boolean;
}

/**
 * A save the extension made while Squurl did not answer, as its native host queues it
 * (docs/protocols/inbox-spool.md): one `items.add`.
 */
export interface QueuedSave {
  /** The browser it was made in, when the native host could tell. */
  browser?: BrowserId;
  /** When it was made. Default: now. */
  at?: string;
  /** The params of its `items.add`: notes and links (no step writes a file beside an entry). */
  params: unknown;
}

/** Which layers a scenario needs; `squurl rpc --stdio` has only the core. */
export type ScenarioLayer = "core" | "service";

export interface Step {
  /**
   * A command name. A step has `call`, `await`, `disconnect`, `connect`, `queue` or
   * `advanceDays`.
   */
  call?: string;
  /**
   * An event name: wait until the client has received an event of this name, not matched by an
   * earlier step, that matches `expect.event`. Events are hints, so only scenarios about events
   * wait for them.
   */
  await?: string;
  /**
   * A client (a key of `clients`) whose connection closes, as when its program quits. Nothing
   * reconnects it unless a later step sends as it.
   */
  disconnect?: string;
  /**
   * A client declared `later: true` (a key of `clients`) connects now. Its answer is an
   * envelope: ok with `result: { handshake }` (`welcome`, `unpaired`, or `pairing` once a
   * pending client's request is up), or the ACCESS_DENIED error its refusal becomes.
   */
  connect?: string;
  /**
   * Saves the extension's native host puts in the Inbox, one entry each, in this order. The step
   * ends when the entries are there, not when they are imported.
   */
  queue?: QueuedSave[] | Record<string, unknown>;
  /**
   * The core's injected clock moves forward this many days (fractions allowed). Like a day
   * passing with the library open, the core runs its daily check before its next request.
   */
  advanceDays?: number;
  /**
   * For `await`: how long to wait, in ms. Default 20000. For `call`: ask again until the answer is
   * the one expected, for this long at most. For what more than one event leads up to.
   */
  within?: number;
  /** Which client sends it (a key of `clients`). Default "app". */
  as?: string;
  params?: unknown;
  /** Groups the call for undo; usually "${someVar}". */
  batch?: string;
  expect?: { result?: unknown; error?: unknown; event?: unknown };
  /**
   * Variables to capture: name -> path in the response (or, for `await`, in `{ event }`), such
   * as "result.outcomes.0.id".
   */
  save?: Record<string, string>;
  /** Shown when the step fails. */
  note?: string;
}

export interface Scenario {
  name: string;
  description?: string;
  /**
   * core (default): runs against any core. service: calls a service command or needs a
   * host-side state or session option (pairing states, pause, allowedCommands).
   */
  layer?: ScenarioLayer;
  /**
   * Plays against the mock only: the real service does not answer it yet, so run.ts skips it
   * over the socket. Remove it once the Swift service does.
   */
  mockOnly?: boolean;
  /** Clients besides "app" (the app itself, every scope). */
  clients?: Record<string, ClientSpec>;
  steps: Step[];
  /** `true`: the steps of text-pairs.json (see text-pairs.ts) follow `steps`. */
  textPairs?: boolean;
  /** Commands the scenario covers, checked against the command table by the coverage test. */
  covers?: string[];
}

/** One fresh, empty library with the scenario's clients connected. */
export interface Session {
  send(client: string, request: RequestEnvelope): Promise<ResponseEnvelope>;
  /** Every event the client has received since the session opened, in order. */
  events(client: string): readonly WireEvent[];
  /** Closes one client's connection, as its program quitting would. */
  disconnect(client: string): Promise<void>;
  /** Connects a `later` client: how its handshake (and, when pending, its request) ended. */
  connect?(client: string): Promise<ResponseEnvelope>;
  /** Puts saves in the Inbox (`queue` steps). */
  queue?(saves: readonly QueuedSave[]): Promise<void>;
  /** Moves the core's injected clock forward (`advanceDays` steps). */
  advanceClock?(ms: number): Promise<void>;
  /** The home folder the core under test sees, when it is not the runner's own. */
  readonly home?: string;
  /** The library's package as the app-level service sees it, when the adapter knows it. */
  readonly library?: string;
  /** Where the folders of given-folders.ts are, for a move. */
  readonly given?: string;
  close(): Promise<void>;
}

export interface Adapter {
  readonly name: string;
  open(clients: Record<string, ClientSpec>): Promise<Session>;
}

export interface ScenarioResult {
  scenario: string;
  passed: boolean;
  failures: string[];
}

export const SCENARIO_DIR = fileURLToPath(new URL("./scenarios", import.meta.url));

export function loadScenarios(dir = SCENARIO_DIR): Scenario[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".yaml"))
    .sort()
    .map((f) => {
      const s = parse(readFileSync(join(dir, f), "utf8")) as Scenario;
      if (!s?.name || !Array.isArray(s.steps)) throw new Error(`${f}: needs name and steps`);
      if (s.textPairs === true) s.steps = [...s.steps, ...textPairSteps(loadTextPairs())];
      if (s.layer !== undefined && s.layer !== "core" && s.layer !== "service") {
        throw new Error(`${f}: layer must be core or service`);
      }
      for (const [i, step] of s.steps.entries()) {
        // A step does one thing: a second action would be skipped silently.
        const actions = [
          step.call,
          step.await,
          step.disconnect,
          step.connect,
          step.queue,
          step.advanceDays,
        ].filter((a) => a !== undefined);
        if (actions.length !== 1) {
          throw new Error(
            `${f}: step ${i + 1} needs exactly one of call, await, disconnect, connect, queue or advanceDays`,
          );
        }
        // Only a client declared `later` can connect, and only once: a typo fails here.
        if (step.connect !== undefined && !s.clients?.[step.connect]?.later) {
          throw new Error(`${f}: step ${i + 1} connects ${step.connect}, not a later client`);
        }
      }
      for (const [key, spec] of Object.entries(s.clients ?? {})) {
        if (spec.label !== undefined && typeof spec.label !== "string") {
          throw new Error(`${f}: client ${key} has a label that is not text`);
        }
        if (spec.later === undefined) continue;
        // A later client connects without a token: set up (`paired`) ones exist from the start.
        if (spec.later !== true || (spec.state !== "unpaired" && spec.state !== "pending")) {
          throw new Error(`${f}: client ${key}: later needs state unpaired or pending`);
        }
        const connects = s.steps.filter((step) => step.connect === key).length;
        if (connects !== 1) throw new Error(`${f}: later client ${key} must connect exactly once`);
      }
      return s;
    });
}

/** The layer a scenario declares (core when it says nothing). */
export function scenarioLayer(s: Scenario): ScenarioLayer {
  return s.layer ?? "core";
}

/** The layer a scenario needs at least: service for a service command, client state or the Inbox. */
export function requiredLayer(s: Scenario): ScenarioLayer {
  const service =
    s.steps.some(
      (step) =>
        step.queue !== undefined || commandsByName.get(step.call ?? "")?.layer === "service",
    ) || Object.values(s.clients ?? {}).some((c) => (c.state ?? "paired") !== "paired" || c.later);
  return service ? "service" : "core";
}

// Commands a core does not answer yet ------------------------------------------------

/** The two cores that play the scenarios. */
export type NotYet = "mock" | "swift";

/**
 * The commands of the contract that one core does not answer yet (not-yet.json), so the contract
 * can land first. A scenario that needs one waits on that core. The list cannot outlive its reason:
 * `notYetAnswered` finds a command on it that the core does answer, and the run fails.
 */
export function notYet(core: NotYet): readonly string[] {
  const file = fileURLToPath(new URL("./not-yet.json", import.meta.url));
  const names = (JSON.parse(readFileSync(file, "utf8")) as Record<NotYet, string[]>)[core];
  for (const name of names) {
    if (!commandsByName.has(name)) throw new Error(`not-yet.json: ${name} is not in the contract`);
  }
  return names;
}

/** The commands a scenario needs that are on `list`: what it calls and what it covers. */
export function waitsFor(s: Scenario, list: readonly string[]): string[] {
  const needs = new Set([...s.steps.map((step) => step.call), ...(s.covers ?? [])]);
  return list.filter((name) => needs.has(name));
}

/**
 * Asks the core for every command on `list`: the ones it answers with anything but
 * UNKNOWN_COMMAND, which are ready to come off the list.
 */
export async function notYetAnswered(list: readonly string[], adapter: Adapter): Promise<string[]> {
  if (list.length === 0) return [];
  const session = await adapter.open({ app: { kind: "app" } });
  const answered: string[] = [];
  try {
    for (const [i, command] of list.entries()) {
      const request = { v: 1, id: `n${i}`, command, params: {} } as RequestEnvelope;
      const reply = await session.send("app", request);
      if (reply.status === "ok" || reply.error.code !== "UNKNOWN_COMMAND") answered.push(command);
    }
  } finally {
    await session.close();
  }
  return answered;
}

// Values --------------------------------------------------------------------------

type Vars = Record<string, unknown>;

function lookup(root: unknown, path: string): unknown {
  let v: unknown = root;
  for (const part of path.split(".")) {
    if (v === null || v === undefined) return undefined;
    v = (v as Record<string, unknown>)[part];
  }
  return v;
}

/** Replaces "${name}" (keeping the value's type) and "a${name}b" (as text) with variables. */
export function interpolate(value: unknown, vars: Vars): unknown {
  if (typeof value === "string") {
    const whole = /^\$\{([\w.]+)\}$/.exec(value);
    if (whole?.[1]) {
      const v = lookup(vars, whole[1]);
      if (v === undefined) throw new Error(`unknown variable ${whole[1]}`);
      return v;
    }
    return value.replace(/\$\{([\w.]+)\}/g, (_, name: string) => {
      const v = lookup(vars, name);
      if (v === undefined) throw new Error(`unknown variable ${name}`);
      return String(v);
    });
  }
  if (Array.isArray(value)) return value.map((v) => interpolate(v, vars));
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    if ("$repeat" in o) {
      // { $repeat: n, each: value }: n copies, with ${i} counting from 0.
      const n = Number(o.$repeat);
      return Array.from({ length: n }, (_, i) => interpolate(o.each, { ...vars, i }));
    }
    if ("$nest" in o) {
      // { $nest: n, objects?: true, value?: v }: v (default 0) inside n arrays, or n objects
      // keyed "a". Built without recursion, so a scenario can send hundreds of levels.
      let nested = o.value === undefined ? 0 : interpolate(o.value, vars);
      for (let i = 0; i < Number(o.$nest); i++) nested = o.objects ? { a: nested } : [nested];
      return nested;
    }
    if ("$long" in o) {
      // { $long: n, of?: text }: a text of n characters (code points), "x" or `of` over and over.
      const of = [...String(interpolate(o.of ?? "x", vars))];
      return Array.from({ length: Number(o.$long) }, (_, i) => of[i % of.length]).join("");
    }
    if ("$json" in o) {
      // { $json: text }: what the JSON text says, for what YAML cannot write (half of a
      // surrogate pair).
      return JSON.parse(String(o.$json));
    }
    return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, interpolate(v, vars)]));
  }
  return value;
}

/**
 * Checks `actual` against a pattern. Objects match when every listed key matches (other keys are
 * ignored); arrays must match element by element; `$`-operators: $any, $absent, $type, $len,
 * $gte, $lte, $contains (an array element matches), $includes (text that holds this text), $not
 * (the pattern does not match), $eq (deep equality, no subset; the order of an object's keys
 * says nothing, and the two cores write them in different ones).
 */
export function match(actual: unknown, pattern: unknown, path = "$"): string[] {
  if (pattern && typeof pattern === "object" && !Array.isArray(pattern)) {
    const p = pattern as Record<string, unknown>;
    const ops = Object.keys(p).filter((k) => k.startsWith("$"));
    if (ops.length > 0) {
      const out: string[] = [];
      for (const op of ops) {
        const arg = p[op];
        switch (op) {
          case "$any":
            if (actual === undefined) out.push(`${path}: missing`);
            break;
          case "$absent":
            if (actual !== undefined) out.push(`${path}: expected no value, got ${show(actual)}`);
            break;
          case "$type": {
            const t = actual === null ? "null" : Array.isArray(actual) ? "array" : typeof actual;
            if (t !== arg) out.push(`${path}: expected ${String(arg)}, got ${t}`);
            break;
          }
          case "$len": {
            const n = (actual as { length?: unknown })?.length;
            if (n !== arg) out.push(`${path}: expected length ${String(arg)}, got ${String(n)}`);
            break;
          }
          case "$gte":
            if (!(typeof actual === "number" && actual >= Number(arg))) {
              out.push(`${path}: expected >= ${String(arg)}, got ${show(actual)}`);
            }
            break;
          case "$lte":
            if (!(typeof actual === "number" && actual <= Number(arg))) {
              out.push(`${path}: expected <= ${String(arg)}, got ${show(actual)}`);
            }
            break;
          case "$contains":
            if (!Array.isArray(actual) || !actual.some((a) => match(a, arg).length === 0)) {
              out.push(`${path}: no element matches ${show(arg)}`);
            }
            break;
          case "$includes":
            if (typeof actual !== "string" || !actual.includes(String(arg))) {
              out.push(`${path}: expected text holding ${show(arg)}, got ${show(actual)}`);
            }
            break;
          case "$not":
            if (match(actual, arg, path).length === 0)
              out.push(`${path}: unexpectedly matches ${show(arg)}`);
            break;
          case "$eq":
            if (exact(actual) !== exact(arg)) {
              out.push(`${path}: expected exactly ${show(arg)}, got ${show(actual)}`);
            }
            break;
          default:
            out.push(`${path}: unknown operator ${op}`);
        }
      }
      return out;
    }
    if (!actual || typeof actual !== "object" || Array.isArray(actual)) {
      return [`${path}: expected an object, got ${show(actual)}`];
    }
    return Object.entries(p).flatMap(([k, v]) =>
      match((actual as Record<string, unknown>)[k], v, `${path}.${k}`),
    );
  }
  if (Array.isArray(pattern)) {
    if (!Array.isArray(actual)) return [`${path}: expected an array, got ${show(actual)}`];
    if (actual.length !== pattern.length) {
      return [`${path}: expected ${pattern.length} elements, got ${actual.length}`];
    }
    return pattern.flatMap((p, i) => match(actual[i], p, `${path}[${i}]`));
  }
  return actual === pattern ? [] : [`${path}: expected ${show(pattern)}, got ${show(actual)}`];
}

/** A value as text that is the same whatever order its objects' keys came in; arrays keep theirs. */
const exact = (v: unknown): string | undefined =>
  JSON.stringify(v, (_, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  );

const show = (v: unknown): string => {
  const s = JSON.stringify(v);
  return s === undefined ? "nothing" : s.length > 160 ? `${s.slice(0, 160)}...` : s;
};

// Running ---------------------------------------------------------------------------

export async function runScenario(scenario: Scenario, adapter: Adapter): Promise<ScenarioResult> {
  const clients: Record<string, ClientSpec> = { app: { kind: "app" }, ...(scenario.clients ?? {}) };
  const session = await adapter.open(clients);
  // `${home}`: the home folder the core under test sees; `${library}`: its library's package;
  // `${given}`: where the folders to bring in are.
  const vars: Vars = {
    home: session.home ?? homedir(),
    ...(session.library ? { library: session.library } : {}),
    ...(session.given ? { given: session.given } : {}),
  };
  const failures: string[] = [];
  let n = 0;
  // Per client: how many of its events earlier `await` steps have looked past.
  const consumed = new Map<string, number>();
  try {
    for (const [index, step] of scenario.steps.entries()) {
      const what =
        step.call ??
        (step.await !== undefined
          ? `await ${step.await}`
          : step.connect !== undefined
            ? `connect ${step.connect}`
            : step.advanceDays !== undefined
              ? `advanceDays ${step.advanceDays}`
              : step.queue !== undefined
                ? "queue"
                : `disconnect ${step.disconnect}`);
      const where = `step ${index + 1} (${what}${step.note ? `: ${step.note}` : ""})`;
      const as = step.as ?? "app";
      if (!clients[as]) {
        failures.push(`${where}: unknown client ${as}`);
        break;
      }
      if (step.advanceDays !== undefined) {
        if (!session.advanceClock || !(step.advanceDays > 0)) {
          failures.push(`${where}: this core has no injected clock, or the days are not positive`);
          break;
        }
        await session.advanceClock(step.advanceDays * 86_400_000);
        continue;
      }
      if (step.queue !== undefined) {
        const saves = interpolate(step.queue, vars);
        if (!session.queue || !Array.isArray(saves) || saves.length === 0) {
          failures.push(`${where}: this core has no Inbox, or there is no save to queue`);
          break;
        }
        await session.queue(saves as QueuedSave[]);
        continue;
      }
      if (step.disconnect !== undefined) {
        if (!clients[step.disconnect] || step.disconnect === "app") {
          failures.push(`${where}: cannot disconnect ${step.disconnect}`);
          break;
        }
        await session.disconnect(step.disconnect);
        continue;
      }
      if (step.await !== undefined) {
        const pattern = interpolate(step.expect?.event ?? {}, vars);
        const deadline = Date.now() + (step.within ?? 20_000);
        let found: WireEvent | undefined;
        let last: string[] = [];
        for (;;) {
          const events = session.events(as);
          for (let i = consumed.get(as) ?? 0; i < events.length; i++) {
            const event = events[i] as WireEvent;
            if (event.event !== step.await) continue;
            last = match(event, pattern, "event");
            if (last.length === 0) {
              found = event;
              consumed.set(as, i + 1);
              break;
            }
          }
          if (found || Date.now() > deadline) break;
          await new Promise((r) => setTimeout(r, 25));
        }
        if (!found) {
          failures.push(
            `${where}: no matching ${step.await} event in ${step.within ?? 20_000} ms${last.length ? `; the last one: ${last.join("; ")}` : ""}`,
          );
          break;
        }
        const shape = Event.safeParse(found);
        if (!shape.success) {
          failures.push(`${where}: the event breaks the contract: ${shape.error.message}`);
          break;
        }
        for (const [name, path] of Object.entries(step.save ?? {})) {
          vars[name] = lookup({ event: found }, path);
        }
        continue;
      }
      let response: ResponseEnvelope;
      if (step.connect !== undefined) {
        if (!clients[step.connect]?.later || !session.connect) {
          failures.push(`${where}: ${step.connect} is not a later client of a service session`);
          break;
        }
        response = await session.connect(step.connect);
      } else if (step.call === undefined) {
        failures.push(`${where}: a step needs call, await, disconnect, connect or queue`);
        break;
      } else {
        const deadline = Date.now() + (step.within ?? 0);
        const wanted = interpolate(step.expect?.result ?? {}, vars);
        for (;;) {
          const request = {
            v: 1,
            id: `s${++n}`,
            command: step.call,
            params: interpolate(step.params ?? {}, vars),
            ...(step.batch ? { batchId: interpolate(step.batch, vars) } : {}),
          } as RequestEnvelope;
          response = await session.send(as, request);
          if (response.id !== request.id) {
            failures.push(`${where}: response id ${show(response.id)} != ${request.id}`);
          }
          const isIt =
            response.status === "ok" && match(response.result, wanted, "result").length === 0;
          if (isIt || Date.now() >= deadline) break;
          await new Promise((r) => setTimeout(r, 25));
        }
      }
      // Whatever the step expects, the reply must have the contract's shape.
      const shape =
        response.status === "ok"
          ? commandsByName.get(step.call ?? "")?.result.safeParse(response.result)
          : ApiError.safeParse(response.error);
      if (shape && !shape.success) {
        failures.push(
          `${where}: the reply breaks the contract: ${shape.error.message.slice(0, 500)}`,
        );
      }
      const expected = interpolate(step.expect ?? {}, vars) as Step["expect"] & object;
      if (expected.error !== undefined) {
        if (response.status !== "error") {
          failures.push(`${where}: expected an error, got ok ${show(response.result)}`);
        } else
          failures.push(
            ...match(response.error, expected.error, "error").map((f) => `${where}: ${f}`),
          );
      } else if (response.status === "error") {
        failures.push(`${where}: ${response.error.code} ${response.error.message}`);
      } else if (expected.result !== undefined) {
        failures.push(
          ...match(response.result, expected.result, "result").map((f) => `${where}: ${f}`),
        );
      }
      for (const [name, path] of Object.entries(step.save ?? {})) {
        const value = lookup(response, path);
        if (value === undefined) failures.push(`${where}: nothing at ${path} to save as ${name}`);
        vars[name] = value;
      }
      // Later steps depend on earlier ones; stop at the first failing step.
      if (failures.length > 0) break;
    }
  } finally {
    await session.close();
  }
  return { scenario: scenario.name, passed: failures.length === 0, failures };
}

export async function runAll(
  adapter: Adapter,
  scenarios = loadScenarios(),
): Promise<ScenarioResult[]> {
  const out: ScenarioResult[] = [];
  for (const s of scenarios) out.push(await runScenario(s, adapter));
  return out;
}
