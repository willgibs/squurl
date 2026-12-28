// The window is about to lose its library: Squurl quits, starts again or closes the window. What
// somebody is typing at that moment is sent first. A field sends what is in it when it is left, so
// leaving it is most of it; whatever holds a change back for another reason says so with
// `onLeaving`.
import type { CommandName } from "@squurl/api/commands";
import type { CoreClient } from "@squurl/core-client";

/** The commands that change the library. The whole table of them, with its summaries, is too much to
 * load with the window for this; a test holds the two together. */
export const CHANGES: ReadonlySet<CommandName> = new Set([
  "items.add",
  "items.amendSave",
  "items.update",
  "items.trash",
  "items.restore",
  "items.deleteForever",
  "items.emptyTrash",
  "items.hide",
  "items.unhide",
  "items.fetchPicture",
  "collections.create",
  "collections.update",
  "collections.delete",
  "collections.addItems",
  "collections.reorder",
  "collections.saveHere",
  "collections.hide",
  "collections.unhide",
  "collections.removeItems",
  "tags.add",
  "tags.remove",
  "tags.rename",
  "tags.update",
  "tags.delete",
  "details.add",
  "details.update",
  "details.remove",
  "descriptions.write",
  "descriptions.removeAll",
  "boards.create",
  "boards.update",
  "boards.trash",
  "boards.restore",
  "boards.deleteForever",
  "boards.applyOps",
  "boards.addItems",
  "boards.arrange",
  "searches.create",
  "searches.update",
  "searches.reorder",
  "searches.delete",
  "moves.start",
  "moves.stop",
  "history.undo",
  "sync.upsert",
] satisfies CommandName[]);

interface Holder {
  what: CommandName;
  send(): unknown;
}

const holders = new Set<Holder>();

/**
 * `send` is called when the window is about to lose its library, after the field in use was left. It
 * sends what is held back at once, and may return when that is answered. `what` is the command it
 * is sent with. Returns how to take it back.
 */
export function onLeaving(what: CommandName, send: () => unknown): () => void {
  const holder = { what, send };
  holders.add(holder);
  return () => void holders.delete(holder);
}

export interface Leaving {
  /** The client given, whose changes are known to `leave`. */
  client: CoreClient;
  /**
   * Leaves the field in use, and resolves once every change under way is answered, or after
   * `limitMs`. Resolves with the changes that are not saved, for the log: the command, and the code
   * of the refusal when there was one. Never what was typed.
   */
  leave(limitMs: number): Promise<string[]>;
}

/** After whatever an answer sets going: promises settle before the next task. A timer would do, but
 * a window nobody sees gets its timers late. */
const nextTask = (): Promise<void> =>
  new Promise((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      done();
    };
    port2.postMessage(null);
  });

export function watchChanges(client: CoreClient): Leaving {
  const underWay = new Map<Promise<unknown>, CommandName>();
  let refused: string[] | null = null;

  const call: CoreClient["call"] = (command, ...args) => {
    const answer = client.call(command, ...args);
    if (!CHANGES.has(command)) return answer;
    underWay.set(answer, command);
    answer.then(
      () => underWay.delete(answer),
      (error: unknown) => {
        underWay.delete(answer);
        const code = (error as { code?: unknown } | null)?.code;
        refused?.push(typeof code === "string" ? `${command} ${code}` : command);
      },
    );
    return answer;
  };

  return {
    client: { ...client, call },
    async leave(limitMs) {
      const unsaved: string[] = [];
      refused = unsaved;
      let over = false;
      const held = new Set<CommandName>();
      const answered = async (): Promise<void> => {
        (document.activeElement as HTMLElement | null)?.blur?.();
        await Promise.allSettled(
          [...holders].map(async ({ what, send }) => {
            held.add(what);
            // One that throws stays among those not saved.
            await send();
            held.delete(what);
          }),
        );
        await nextTask();
        // An answer can set the next change going.
        while (underWay.size > 0 && !over) {
          await Promise.allSettled(underWay.keys());
          await nextTask();
        }
      };
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        answered(),
        new Promise((done) => {
          timer = setTimeout(done, limitMs);
        }),
      ]);
      clearTimeout(timer);
      over = true;
      if (refused === unsaved) refused = null;
      return [...unsaved, ...new Set([...held, ...underWay.values()])];
    },
  };
}
