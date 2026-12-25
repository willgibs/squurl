// What stands beside a part of the open picture: its words where no row of the Inspector says them,
// the field they are written in, and what to do while a frame is asked for.
import { DETAIL_WORDS_MAX } from "@squurl/api/limits";
import type { ItemDetail } from "@squurl/api/types";
import { AgentMark, cleanUntrustedText, Glass } from "@squurl/ui";
import {
  type ReactElement,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { onLeaving } from "../leaving.ts";
import { type Rect, type Stage, stageRect } from "../shell/zoom.ts";
import { beside } from "./places.ts";
import { byAgent } from "./state.ts";

/** The field's width, and the most the words take. */
const WIDE = 280;
/** More of the words than this is in the Inspector alone. */
const WORDS_MOST = 240;

interface Place {
  /** The part, the room there is in the window, and the picture. */
  part: Rect;
  room: Rect;
  within: Rect;
}

export function Beside(
  p: Place & {
    detail: ItemDetail;
    /** The picture is on its way to the part: the words come once it is there. */
    late: boolean;
  },
): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [late] = useState(p.late);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const [w, h] = [el.offsetWidth, el.offsetHeight];
    setSize((was) => (was.w === w && was.h === h ? was : { w, h }));
  });
  const { x, y } = beside(p.part, size, p.room, p.within);
  return (
    <div
      ref={box}
      className="sq-tooltip sq-pointed-words"
      data-late={late || undefined}
      style={{ left: x, top: y, maxWidth: Math.min(WIDE, p.room.w) }}
      aria-hidden="true"
    >
      {byAgent(p.detail) ? <AgentMark size={12} /> : null}
      {cleanUntrustedText(p.detail.words ?? "", WORDS_MOST)}
    </div>
  );
}

export function Field(
  p: Place & {
    /** What is in it, for whoever keeps it. */
    words: { current: string };
    /** Why it was not kept. */
    refusal?: string | undefined;
    onKeep(byKey: boolean): void;
    onDrop(): void;
  },
): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(p.words.current);
  const [high, setHigh] = useState(38);
  // It grows with its words, and over a part it grows upward.
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured for each text.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
    setHigh(box.current?.offsetHeight ?? el.offsetHeight);
  }, [text, p.refusal]);
  useEffect(() => field.current?.focus({ preventScroll: true }), []);
  // It takes the focus back when nothing else has it, so leaving it does not keep its words.
  const leaving = useEffectEvent(() => p.onKeep(false));
  useEffect(() => onLeaving("details.add", () => leaving()), []);
  const { x, y } = beside(p.part, { w: WIDE, h: high }, p.room, p.within);
  const why = useId();
  return (
    <div ref={box} className="sq-pointed-field" style={{ left: x, top: y, width: WIDE }}>
      <textarea
        ref={field}
        aria-describedby={p.refusal ? why : undefined}
        aria-label="Words for the detail"
        placeholder="Say why, or press Return"
        rows={1}
        value={text}
        maxLength={DETAIL_WORDS_MAX}
        onChange={(e) => {
          p.words.current = e.target.value;
          setText(e.target.value);
        }}
        onBlur={(e) => {
          // The whole window lost the focus, or the press was on the frame: it is still being written.
          if (document.activeElement === e.currentTarget) return;
          const to = e.relatedTarget;
          if (!to || to.matches(".sq-morph")) {
            e.currentTarget.focus({ preventScroll: true });
            return;
          }
          if (!to.closest(".sq-focus-zoom")) p.onKeep(false);
        }}
        onKeyDown={(e) => {
          // What an input method is composing with is its own.
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) p.onKeep(true);
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            p.onDrop();
          }
        }}
      />
      {p.refusal ? (
        <p id={why} role="alert">
          {p.refusal}.
        </p>
      ) : null}
    </div>
  );
}

/** What to do, where neither the Inspector nor the line under the picture says it. */
export function Hint(p: { text: string; stage: Stage; foot: number }): ReactElement {
  const r = stageRect(p.stage);
  return (
    <Glass className="sq-pointed-hint" style={{ left: r.x + r.w / 2, bottom: p.foot }} role="note">
      <b>{p.text}</b>
      <span>Esc to cancel</span>
    </Glass>
  );
}
