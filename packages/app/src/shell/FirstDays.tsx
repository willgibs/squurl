// How more gets in, said while a library holds next to nothing. It stands at the foot of the page,
// after the last card and inside the grid's own scroller, so it is never over a picture.
import { Icon, IconButton } from "@squurl/ui";
import { ChevronRight, FolderDown, Globe, ImageDown, type LucideIcon, X } from "lucide-react";
import { type ReactElement, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { onResize } from "../resize.ts";
import { PAD } from "./gridRoom.ts";

export interface FirstDaysProps {
  area: RefObject<HTMLElement | null>;
  /** Settings on Browser, and on Capture. */
  onBrowser(): void;
  onFolder(): void;
  onClose(): void;
}

/** Between the last card and this, and between this and the window's foot. */
const ABOVE = 40;
const BELOW = 16;

export function FirstDays(p: FirstDaysProps): ReactElement | null {
  const { area } = p;
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const [top, setTop] = useState<number | null>(null);
  const self = useRef<HTMLElement>(null);
  // A new grid (another order, a retry) has a new scroller, so this looks at each drawing.
  useLayoutEffect(() => {
    setScroller(area.current?.querySelector<HTMLElement>(".sq-shell-grid") ?? null);
  });
  useLayoutEffect(() => {
    const spacer = scroller?.querySelector<HTMLElement>(":scope > .sq-grid-spacer");
    const own = self.current;
    if (!scroller || !spacer || !own) return;
    const measure = () => {
      const foot = scroller.clientHeight - own.offsetHeight - BELOW;
      setTop(Math.max(spacer.offsetHeight - PAD + ABOVE, foot));
    };
    return onResize([spacer, scroller, own], measure);
  }, [scroller]);
  if (!scroller) return null;
  return createPortal(
    <section
      ref={self}
      className="sq-first-days"
      aria-label="More ways to add"
      style={top === null ? { visibility: "hidden" } : { top }}
    >
      <Way
        icon={Globe}
        title="Save from your browser"
        text="Right-click a picture, link or page to save it."
        onOpen={p.onBrowser}
      />
      <Way
        icon={ImageDown}
        title="Drop or paste"
        text="Pictures, videos, files and links, anywhere in this window."
      />
      <Way
        icon={FolderDown}
        title="Watch a folder"
        text="What appears in it is added: your screenshots, for one."
        onOpen={p.onFolder}
      />
      <IconButton
        label="Close"
        size={24}
        tone="muted"
        className="sq-first-days-close"
        onClick={p.onClose}
      >
        <Icon icon={X} size={14} />
      </IconButton>
    </section>,
    scroller,
  );
}

function Way(p: {
  icon: LucideIcon;
  title: string;
  text: string;
  onOpen?: () => void;
}): ReactElement {
  const inside = (
    <>
      <Icon icon={p.icon} size={16} />
      <span>
        <span className="sq-first-days-title">
          {p.title}
          {p.onOpen ? <Icon icon={ChevronRight} size={14} /> : null}
        </span>
        <span className="sq-first-days-text">{p.text}</span>
      </span>
    </>
  );
  const { onOpen } = p;
  if (!onOpen) return <p className="sq-first-days-way">{inside}</p>;
  return (
    <button
      type="button"
      className="sq-unbutton sq-first-days-way"
      onClick={(e) => e.detail <= 1 && onOpen()}
    >
      {inside}
    </button>
  );
}
