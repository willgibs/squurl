// What a person does before its code is here. The code of most acts (adding, changing) comes just after the
// first screen (parts.ts). One asked for sooner waits for it and is then done as it was meant when it was
// asked for: once, and in the order asked, whichever part has its code. From then on an act runs at once.
//
// What it acts on is therefore handed over with it, never read as it runs: by then something else can be
// chosen, or another page can show. And no act asks for another in here: Undo waits for the first to end, and
// the second would wait for Undo.
import type { LazyPart } from "../lazy.ts";

/** How many wait to begin, and when the last of them has begun. */
let waiting = 0;
let begun: Promise<unknown> = Promise.resolve();
/** Those that had to wait, until they are done; none of these rejects. */
const late = new Set<Promise<unknown>>();
const losing = new Set<() => void>();
const nothing = () => {};

/** Puts one at the end of the line: it begins after `turn`, and the next one after it has begun. */
function inLine<R>(
  turn: Promise<unknown>,
  code: () => Promise<(() => R | Promise<R>) | null>,
): Promise<R | null> {
  waiting++;
  // Not waited for in the line, or a long one would hold up the next.
  let answer: Promise<R | null> = Promise.resolve(null);
  begun = turn.then(code).then((run) => {
    waiting--;
    if (!run) return;
    answer = (async () => run())();
    answer.catch(nothing);
  });
  const done = begun.then(() => answer);
  const over = done.then(nothing, nothing).then(() => void late.delete(over));
  late.add(over);
  return done;
}

/**
 * Does `run` with its code: at once where that is here, else as it comes, after whatever was asked for before
 * it. Null when the code could not be fetched and nothing was done, which has been said by then (`onLost`);
 * the next act asks for it again.
 */
export function doWith<T, R>(
  part: LazyPart<T>,
  run: (part: T) => R | Promise<R>,
): Promise<R | null> {
  const here = part.ready();
  if (here !== null && waiting === 0) return (async () => run(here))();
  return inLine(begun, () =>
    part.load().then(
      (code) => () => run(code),
      () => {
        for (const say of [...losing]) say();
        return null;
      },
    ),
  );
}

/**
 * Does `run` once everything asked for before it is done, where some of that had to wait for its code: at once
 * otherwise. For Undo, which takes back what was asked for last and not what was done last by then.
 */
export function afterActs(run: () => void): void {
  if (late.size === 0) run();
  else void inLine(Promise.all(late), async () => run);
}

/** Calls `say` for each act whose code did not come. */
export function onLost(say: () => void): () => void {
  losing.add(say);
  return () => {
    losing.delete(say);
  };
}
