// What the picture-text caption draws: the quote cut to the card it stands on, which is measured,
// the found words marked, and before it where they stand: in the picture, on a page, or in what was
// said of a part of it. A description is a sentence of its own and goes without quotes, after the mark
// of who wrote it.
import type { FoundWords } from "@squurl/data";
import { AgentMark, Icon } from "@squurl/ui";
import { Scan, TextQuote, Type } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { onResize } from "../resize.ts";
import {
  type CaptionPart,
  captionParts,
  pageNumber,
  snippetText,
  textDirection,
} from "./matchCaption.ts";

/** The chip's distance from the card's right edge (grid.css, .sq-card-source). */
const EDGE = 10;

let canvas: CanvasRenderingContext2D | null = null;

/** Whether parts drawn in `span`'s type, the found ones in the mark's weight, fit `room` px. */
function measure(span: HTMLElement, room: number) {
  canvas ??= document.createElement("canvas").getContext("2d");
  const style = getComputedStyle(span);
  const bold = style.getPropertyValue("--sq-weight-semibold") || "600";
  return (parts: readonly CaptionPart[]) => {
    if (!canvas) return true;
    let width = 0;
    for (const part of [{ text: "“”", found: false }, ...parts]) {
      canvas.font = `${part.found ? bold : style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      width += canvas.measureText(part.text).width;
    }
    return width <= room;
  };
}

export function PictureCaption(p: { found: FoundWords; search: string }) {
  const { search } = p;
  const { snippet, page, detail, describedBy } = p.found;
  const bare = page !== undefined || describedBy !== undefined;
  const ref = useRef<HTMLSpanElement>(null);
  const [parts, setParts] = useState<CaptionPart[]>([]);
  useLayoutEffect(() => {
    const span = ref.current;
    const chip = span?.parentElement;
    const card = chip?.parentElement;
    if (!span || !chip || !card) return;
    const cut = () => {
      // The chip's widest, less what stands in it beside the quote.
      const room =
        card.clientWidth - chip.offsetLeft - EDGE - (chip.offsetWidth - span.offsetWidth);
      // A pixel to spare: canvas and layout round apart.
      const fits = measure(span, room - 1);
      setParts(captionParts(snippet, search, fits, describedBy && "description"));
    };
    // A card changes size with the window and the card size.
    return onResize([card], cut);
  }, [snippet, search, describedBy]);
  const quote = (
    <span ref={ref} className="sq-card-quote">
      {bare ? null : "“"}
      <bdi dir={textDirection(snippetText(snippet))}>
        {parts.map((p, i) =>
          p.found ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: the runs of one line, redrawn whole.
            <mark key={i}>{p.text}</mark>
          ) : (
            p.text
          ),
        )}
      </bdi>
      {bare ? null : "”"}
    </span>
  );
  return page ? (
    <>
      <span className="sq-card-quote-page">Page {pageNumber(page)} ·</span>
      {quote}
    </>
  ) : (
    <>
      {describedBy === "agent" ? (
        <AgentMark size={14} />
      ) : (
        <Icon icon={describedBy ? TextQuote : detail ? Scan : Type} size={14} />
      )}
      {quote}
    </>
  );
}
