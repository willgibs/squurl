// What a chosen picture is on this board for: a few words to press and a line of one's own, over
// the bar. The caption under the picture is written as it is said, so there is nothing to confirm;
// all of it is one undo once the panel closes.
import { keptTake, TAKE_WORDS } from "@squurl/api/board-take";
import { BOARD_TAKE_WORDS_MAX } from "@squurl/api/limits";
import type { BoardTake, BoardTakeKind, NodeID } from "@squurl/api/types";
import type { BoardView } from "@squurl/canvas";
import { PopoverContent } from "@squurl/ui";
import {
  type KeyboardEvent,
  type ReactElement,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

const KEYS: Record<BoardTakeKind, string> = {
  color: "C",
  type: "T",
  layout: "L",
  mood: "M",
  detail: "D",
  not_this: "N",
};

export function TakePanel(p: {
  view: BoardView;
  /** The picture. */
  id: NodeID;
  take: BoardTake | undefined;
  onClose(): void;
}): ReactElement {
  const { view, id } = p;
  // As they are typed: on the board they stand without the space that comes before the next word.
  const [words, setWords] = useState(p.take?.words ?? "");
  const kinds = p.take?.kinds ?? [];
  const field = useRef<HTMLInputElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  // The keys at once, not with the next frame as a popover takes them by itself: the letter that
  // follows W would still go to the board, and Return would close the panel with nothing said.
  const opened = useCallback((el: HTMLDivElement | null) => {
    rows.current = el;
    el?.querySelector<HTMLElement>('.sq-take-pick[tabindex="0"]')?.focus({ preventScroll: true });
  }, []);
  /** The word that Tab comes to; the arrows go on from it. */
  const [stop, setStop] = useState<BoardTakeKind>(kinds[0] ?? "color");
  const say = (take: BoardTake) => view.setTake(id, keptTake(take));
  const turn = (kind: BoardTakeKind) =>
    say({
      kinds: kinds.includes(kind) ? kinds.filter((k) => k !== kind) : [...kinds, kind],
      words,
    });

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
    // Return ends it, from the line and from the words above it, which Space presses.
    if (e.key === "Enter") {
      e.preventDefault();
      p.onClose();
      return;
    }
    const picks = [...e.currentTarget.querySelectorAll<HTMLElement>(".sq-take-pick")];
    if (e.target === field.current) {
      if (e.key !== "ArrowUp") return;
      e.preventDefault();
      picks.find((el) => el.tabIndex === 0)?.focus();
      return;
    }
    const kind = TAKE_WORDS.find(([k]) => KEYS[k] === e.key.toUpperCase())?.[0];
    const at = picks.indexOf(e.target as HTMLElement);
    const by = { ArrowLeft: -1, ArrowRight: 1, Home: -at, End: picks.length - 1 - at }[e.key];
    if (kind) turn(kind);
    else if (e.key === "ArrowDown") field.current?.focus();
    else if (by !== undefined && at >= 0) picks[at + by]?.focus();
    else return;
    e.preventDefault();
  };

  return (
    <PopoverContent
      side="top"
      align="center"
      sideOffset={14}
      className="sq-take-panel"
      data-board-keep=""
      finalFocus={() => view.keysAt}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: what is in it are the controls. */}
      <div ref={opened} className="sq-take-rows" onKeyDown={onKeyDown}>
        <Held view={view} id={id} take={p.take} rows={rows} />
        {/* biome-ignore lint/a11y/useSemanticElements: a fieldset draws its own frame. */}
        <div role="group" aria-label="What to take from it" className="sq-take-picks">
          {TAKE_WORDS.map(([kind, word]) => (
            <button
              key={kind}
              type="button"
              className="sq-unbutton sq-take-pick"
              data-kind={kind}
              tabIndex={kind === stop ? 0 : -1}
              aria-pressed={kinds.includes(kind)}
              aria-keyshortcuts={KEYS[kind]}
              onFocus={() => setStop(kind)}
              onClick={() => turn(kind)}
            >
              {word}
            </button>
          ))}
        </div>
        <input
          ref={field}
          className="sq-shell-input"
          aria-label="In your own words"
          placeholder={
            kinds.includes("not_this") ? "Why not, in a few words" : "What about it, in a few words"
          }
          value={words}
          maxLength={BOARD_TAKE_WORDS_MAX}
          autoComplete="off"
          onChange={(e) => {
            setWords(e.target.value);
            say({ kinds, words: e.target.value });
          }}
        />
      </div>
    </PopoverContent>
  );
}

/**
 * While the panel is open: it has the keys, and the picture and its caption stay in sight beside it.
 * Once it closes, what was said is sent, and the next thing said is an undo of its own.
 */
function Held({
  view,
  id,
  take,
  rows,
}: {
  view: BoardView;
  id: NodeID;
  take: BoardTake | undefined;
  rows: RefObject<HTMLElement | null>;
}): null {
  useEffect(() => () => view.engine.flush(), [view]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a longer caption reaches further down.
  useEffect(() => {
    const panel = rows.current?.closest<HTMLElement>(".sq-take-panel");
    if (!panel) return;
    // It is placed after it is drawn, and grows into its place, which its holder has at once.
    const frame = requestAnimationFrame(() => {
      const at = (panel.parentElement ?? panel).getBoundingClientRect();
      if (at.height > 0) view.uncover(id, at);
    });
    return () => cancelAnimationFrame(frame);
  }, [view, id, take, rows]);
  return null;
}
