import type { Collection, CollectionID, RGB24 } from "@squurl/api/types";
import {
  Icon,
  RailHeader,
  RailLink,
  RailMosaic,
  RailNav,
  RailSection,
  SidebarRail,
} from "@squurl/ui";
import { Box, EyeOff, History, Inbox, LayoutGrid, type LucideIcon, Trash2 } from "lucide-react";
import { memo, type ReactElement } from "react";
import { fullName } from "../collections/names.ts";
import { collectionView, FIXED_VIEWS, type FixedView, FOOT_VIEWS, type ViewId } from "./views.ts";

const ICONS: Record<FixedView, LucideIcon> = {
  all: LayoutGrid,
  inbox: Inbox,
  unsorted: Box,
  rediscover: History,
  hidden: EyeOff,
  trash: Trash2,
};

const EMPTY = "var(--sq-fill-control)";
const hex = (c: RGB24 | null | undefined): string =>
  c === null || c === undefined ? EMPTY : `#${c.toString(16).padStart(6, "0")}`;

export interface RailProps {
  view: ViewId;
  onView(view: ViewId): void;
  collections: readonly Collection[];
  mosaics: ReadonlyMap<CollectionID, readonly (RGB24 | null)[]>;
  inboxCount: number | null;
  sample: boolean;
}

/** Parents first, each followed by the collections inside it (one level of nesting). */
function ordered(collections: readonly Collection[]): Collection[] {
  const top = collections.filter((c) => !c.parentId);
  const out: Collection[] = [];
  for (const parent of top) {
    out.push(parent);
    for (const c of collections) if (c.parentId === parent.id) out.push(c);
  }
  // Orphans (a parent that is gone) still show.
  for (const c of collections) if (!out.includes(c)) out.push(c);
  return out;
}

export const Rail = memo(function Rail(props: RailProps): ReactElement {
  const { view, onView } = props;
  const row = (v: { id: FixedView; label: string }) => (
    <RailLink
      key={v.id}
      href={`#${v.id}`}
      icon={<Icon icon={ICONS[v.id]} />}
      current={view === v.id}
      onNavigate={() => onView(v.id)}
      {...(v.id === "inbox" && props.inboxCount !== null && props.inboxCount > 0
        ? { count: props.inboxCount }
        : {})}
    >
      {v.label}
    </RailLink>
  );
  return (
    <SidebarRail className="sq-shell-rail">
      {/* The window's own controls sit here in the Mac app; the strip drags the window. */}
      <RailHeader>
        <span className="sq-shell-drag" data-drag-region="" aria-hidden="true" />
      </RailHeader>
      <RailNav label="Library views">
        {/* Board R11-2: the list scrolls when collections are many; the two bins stay at the foot. */}
        <div className="sq-shell-rail-list">
          <div className="sq-shell-rail-views">{FIXED_VIEWS.map(row)}</div>
          {props.collections.length > 0 ? (
            <>
              <RailSection title="Collections" />
              <RailNav label="Collections">
                {ordered(props.collections).map((c) => {
                  const colours = props.mosaics.get(c.id) ?? [];
                  const id = collectionView(c.id);
                  return (
                    <RailLink
                      key={c.id}
                      href={`#${id}`}
                      icon={
                        <RailMosaic
                          colours={[
                            hex(colours[0]),
                            hex(colours[1]),
                            hex(colours[2]),
                            hex(colours[3]),
                          ]}
                        />
                      }
                      current={view === id}
                      onNavigate={() => onView(id)}
                    >
                      {fullName(c)}
                    </RailLink>
                  );
                })}
              </RailNav>
            </>
          ) : null}
        </div>
        <div className="sq-shell-rail-foot">{FOOT_VIEWS.map(row)}</div>
      </RailNav>
      {props.sample ? (
        // DERIVED: the sample-library marker sits quietly at the foot of the rail.
        // The fuller wording is the note's name rather than visually hidden text: hidden text
        // overflows its 1 px box, so the accessibility tree laid it out far past the rail.
        <p
          className="sq-shell-sample"
          role="note"
          aria-label="Sample library: example items for trying Squurl, not your own library"
        >
          <span aria-hidden="true">Sample library</span>
        </p>
      ) : null}
    </SidebarRail>
  );
});
