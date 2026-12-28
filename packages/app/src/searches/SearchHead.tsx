// A kept search's own page says where you are, as a collection's does: its name at the head of the
// grid and how much it finds. While what the search field holds is not what was kept, it offers to
// keep the change or to put the search back. Its name is written here, as it is kept and later.
import type { KeptSearch } from "@squurl/api/types";
import { Icon, IconButton, useRenameField } from "@squurl/ui";
import { Ellipsis } from "lucide-react";
import {
  type ReactElement,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { fullName, NAME_MAX } from "../collections/names.ts";
import { onResize } from "../resize.ts";
import { HeadName } from "../shell/HeadName.tsx";
import { useGridScroll } from "../shell/headScroll.ts";
import { plural } from "../shell/messages.ts";

/** Between the head's foot and the first cards. */
const HEAD_GAP = 22;

export interface SearchHeadProps {
  kept: KeptSearch;
  /** The items the grid shows, once it knows; null too for pictures like one, always the nearest. */
  total: number | null;
  changed: boolean;
  naming: boolean;
  onNamed(name: string | null, left: boolean): void;
  onKeepChange(): void;
  onPutBack(): void;
  onMenu(from: Element): void;
  /** Said on the line after the count: that only what comes closest shows. */
  says: ReactNode;
  /** The grid's area, whose scroller the head moves with. */
  area: RefObject<HTMLElement | null>;
  /** The grid's top inset the head needs, before paint. */
  onRoom(px: number): void;
}

export function SearchHead(p: SearchHeadProps): ReactElement {
  const { kept, onRoom } = p;
  const head = useRef<HTMLElement>(null);
  useGridScroll(head, p.area);
  useLayoutEffect(() => {
    const el = head.current;
    if (!el) return;
    return onResize([el], () => onRoom(el.offsetTop + el.offsetHeight + HEAD_GAP));
  }, [onRoom]);
  // The count stays while a change is looked up, so what stands beside it does not jump.
  const last = useRef<number | null>(null);
  if (p.total !== null) last.current = p.total;
  const total = last.current;
  return (
    <header ref={head} className="sq-shell-head" data-shelf={kept.id}>
      {p.naming ? (
        <NameInHead key={kept.id} name={fullName(kept)} onDone={p.onNamed} />
      ) : (
        <div className="sq-search-title">
          <HeadName>{fullName(kept)}</HeadName>
          <IconButton
            size={24}
            className="sq-search-more"
            tone="muted"
            label={`Actions for ${fullName(kept)}`}
            aria-haspopup="menu"
            onClick={(e) => p.onMenu(e.currentTarget)}
          >
            <Icon icon={Ellipsis} size={14} />
          </IconButton>
        </div>
      )}
      <div className="sq-shell-head-facts">
        {/* One that finds nothing says so in the page's middle. */}
        {total !== null && (total > 0 || p.changed) ? <span>{plural(total, "item")}</span> : null}
        {p.says}
        {p.changed ? (
          <>
            <button
              type="button"
              className="sq-unbutton sq-shell-head-link"
              onClick={(e) => e.detail <= 1 && p.onKeepChange()}
            >
              Keep Change
            </button>
            <button
              type="button"
              className="sq-unbutton sq-shell-head-link sq-shell-head-more"
              onClick={(e) => e.detail <= 1 && p.onPutBack()}
            >
              Put Back
            </button>
          </>
        ) : null}
      </div>
    </header>
  );
}

/** The name as a field in its place: whatever closes it, the search has a name. */
function NameInHead({
  name,
  onDone,
}: {
  name: string;
  onDone(name: string | null, left: boolean): void;
}): ReactElement {
  // The text the field opened with: the name may change elsewhere while it is open.
  const [opened] = useState(name);
  const typed = useRef<string | null>(null);
  const field = useRenameField({
    keep: (text) => {
      const next = text.trim() || null;
      typed.current = next !== opened.trim() ? next : null;
      return null;
    },
    close: (how) => onDone(how === "canceled" ? null : typed.current, how === "left"),
  });
  return (
    <input
      className="sq-search-name-field"
      aria-label="Name of the search"
      defaultValue={opened}
      maxLength={NAME_MAX}
      autoComplete="off"
      spellCheck={false}
      // biome-ignore lint/a11y/noAutofocus: the field appears because the person asked to keep or to rename.
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={field.onKeyDown}
      onBlur={field.onBlur}
    />
  );
}
