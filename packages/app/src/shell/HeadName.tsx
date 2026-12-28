// The name at the head of a page, on three lines at most, with the way up before it. The clamp ends
// the third line with "…" and goes on drawing those after it, and in tall scripts their marks reach
// up into the third: no edge parts the two. So what comes after it is drawn further down, out of the
// name's clip, which then only has to leave room for the focus ring of the way up.
import { type ReactElement, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { onResize } from "../resize.ts";

const LINES = 3;
const PAST = "sq-shell-head-past";

/** Where in the words of `name` its fourth line begins; null when it has none. */
function fourthLine(name: HTMLElement): number | null {
  if (name.scrollHeight <= name.clientHeight) return null;
  // A copy without the cut made for other words or another width: words set apart break elsewhere.
  const whole = name.cloneNode(true) as HTMLElement;
  for (const past of whole.querySelectorAll(`.${PAST}`)) past.replaceWith(...past.childNodes);
  whole.querySelector("br")?.remove();
  whole.normalize();
  whole.style.cssText = `position: absolute; visibility: hidden; width: ${name.getBoundingClientRect().width}px`;
  name.after(whole);
  const range = document.createRange();
  range.setStart(whole, 0);
  const isPast = (text: Node, end: number) => {
    range.setEnd(text, end);
    const tops: number[] = [];
    for (const { top, height } of range.getClientRects())
      if (height > 0 && !tops.some((t) => Math.abs(t - top) < height / 2)) tops.push(top);
    return tops.length > LINES;
  };
  const texts = document.createTreeWalker(whole, NodeFilter.SHOW_TEXT);
  let before = 0;
  let found: number | null = null;
  for (let text = texts.nextNode(); text && found === null; text = texts.nextNode()) {
    const words = text.nodeValue ?? "";
    if (isPast(text, words.length)) {
      let [low, high] = [0, words.length - 1];
      while (low < high) {
        const middle = (low + high) >> 1;
        if (isPast(text, middle + 1)) high = middle;
        else low = middle + 1;
      }
      // Never between the two halves of one character.
      found = before + low - (/[\uDC00-\uDFFF]/.test(words.charAt(low)) ? 1 : 0);
    }
    before += words.length;
  }
  whole.remove();
  return found;
}

export function HeadName(p: {
  /** Where the page belongs: its name, and the link or button that goes there. */
  up?: { name: string; way(words: ReactNode): ReactElement } | undefined;
  children: string;
}): ReactElement {
  const { up, children: own } = p;
  const ref = useRef<HTMLHeadingElement>(null);
  const [past, setPast] = useState<number | null>(null);
  const before = up ? `${up.name} / ` : "";
  const words = before + own;
  // biome-ignore lint/correctness/useExhaustiveDependencies: other words can take as much room.
  useLayoutEffect(() => {
    const name = ref.current;
    if (!name) return;
    return onResize([name], () => setPast(fourthLine(name)));
  }, [words]);
  /** The words, which begin at `from`, with those past the third line apart. */
  const drawn = (words: string, from: number): ReactNode => {
    const seen = past === null ? words.length : Math.max(0, past - from);
    if (seen >= words.length) return words;
    return (
      <>
        {words.slice(0, seen)}
        {/* The third line ends here, also where the words apart would break elsewhere (Thai). */}
        {past !== null && past >= from ? <br aria-hidden /> : null}
        <span className={PAST}>{words.slice(seen)}</span>
      </>
    );
  };
  return (
    <h1 ref={ref} className="sq-shell-head-name">
      {up ? (
        <span className="sq-shell-head-parent">
          {up.way(drawn(up.name, 0))}
          {drawn(" / ", up.name.length)}
        </span>
      ) : null}
      {drawn(own, before.length)}
    </h1>
  );
}
