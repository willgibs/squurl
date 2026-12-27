// A collection on its way out of the app as one file: what goes along, what is asked about before it
// does, and the file itself, small, which can be dragged from here. It is a page of the collection's
// first pictures: whoever sends it knows it by those, not by an icon.
import type { Collection, CollectionsFileFactsResult, Item } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { Button, Popover, PopoverContent, Switch } from "@squurl/ui";
import {
  type ReactElement,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CollectionFileAnswer, CollectionFileOut, CollectionFileWanted } from "../host.ts";
import { useEvent } from "../shell/hooks.ts";
import type { MediaOf } from "../shell/media.ts";
import { errorText, plural } from "../shell/messages.ts";
import type { Toast } from "../shell/useUndoLog.ts";
import { collectionView, queryFor } from "../shell/views.ts";
import {
  foundWords,
  goesAlong,
  isLarge,
  LARGE,
  noFileWords,
  placesStay,
  sizeWords,
  staysWords,
} from "./fileWords.ts";
import { displayName } from "./names.ts";

/** The pictures on the small page, and how many items are looked at for them. */
const SHOWN = 21;
const LOOKED_AT = 48;
/** A pointer resting on the page this long means to drag: the file is made ahead of it. */
const NEAR_MS = 150;
/** One larger than this takes seconds and as much room: it is made once it is dragged. */
const AHEAD_BYTES = 200_000_000;
const DRAG_PX = 4;
/** What several changes in a row are waited for. */
const CHANGE_MS = 300;

export interface FilePanelProps {
  collection: Collection;
  client: CoreClient;
  mediaOf: MediaOf;
  out: CollectionFileOut;
  onClose(): void;
  toast: Toast;
}

/** The name over its page, or the toolbar once that has scrolled away. */
function itsName(): Element | null {
  const name = document.querySelector(".sq-shell-head-name");
  const isSeen = name !== null && name.getBoundingClientRect().bottom > 0;
  return isSeen ? name : document.querySelector(".sq-shell-toolbar-wrap");
}

/** The panel in its popover, from the moment it is there until it has closed. */
export function FilePopover(
  p: Omit<FilePanelProps, "onClose"> & {
    /** Its shelf, on the page of all collections; null on its own page. */
    shelf: HTMLElement | null;
    onClosed(): void;
  },
): ReactElement {
  const { shelf, onClosed, ...panel } = p;
  const save = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(true);
  return (
    <Popover open={open} onOpenChange={setOpen} onOpenChangeComplete={(is) => is || onClosed()}>
      <PopoverContent
        align="start"
        className="sq-file-panel"
        anchor={() => shelf ?? itsName()}
        initialFocus={save}
        finalFocus={() =>
          shelf ?? document.querySelector<HTMLElement>(".sq-shell-grid [tabindex='0']")
        }
        title={`Save “${displayName(p.collection)}” as a File`}
      >
        <FilePanel {...panel} save={save} onClose={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

/** What would go, and the first pictures of it; asked anew when the library changes. */
function useFacts(client: CoreClient, id: Collection["id"]) {
  const [facts, setFacts] = useState<CollectionsFileFactsResult | null>(null);
  const [items, setItems] = useState<readonly Item[]>([]);
  const [version, setVersion] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = client.subscribe((e) => {
      if (e.event !== "changes") return;
      clearTimeout(timer);
      timer = setTimeout(() => setVersion((v) => v + 1), CHANGE_MS);
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [client]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again for every version.
  useEffect(() => {
    let live = true;
    client.call("collections.fileFacts", { id }).then(
      (answer) => {
        if (!live) return;
        setFacts(answer);
        setFailed(null);
      },
      (e) => live && setFailed(errorText(e)),
    );
    const first = async () => {
      const { filter, sort } = queryFor(collectionView(id), "");
      const { rows } = await client.call("items.query", {
        ...(filter ? { filter } : {}),
        ...(sort ? { sort } : {}),
        limit: LOOKED_AT,
      });
      if (rows.length === 0) return [];
      return (await client.call("items.get", { ids: rows.map((r) => r[0]) })).items;
    };
    first().then(
      (found) => live && setItems(found),
      // The page stays empty: the file is what counts.
      () => {},
    );
    return () => {
      live = false;
    };
  }, [client, id, version]);
  return { facts, items, version, failed };
}

type Doing = "save" | "share" | "drag";

function FilePanel(
  p: FilePanelProps & { save: React.RefObject<HTMLButtonElement | null> },
): ReactElement {
  const { collection: c, client, out, toast } = p;
  const { facts, items, version, failed } = useFacts(client, c.id);
  const [notes, setNotes] = useState(false);
  const [details, setDetails] = useState(false);
  const [descriptions, setDescriptions] = useState(false);
  const [places, setPlaces] = useState(false);
  const wanted: CollectionFileWanted = {
    id: c.id,
    name: displayName(c),
    notes: notes && facts?.notes !== 0,
    details: details && facts?.details !== 0,
    descriptions: descriptions && facts?.descriptions !== 0,
    places: places && facts?.places !== 0,
    version: String(version),
  };

  const [doing, setDoing] = useState<Doing | null>(null);
  const run = async (what: Doing, act: () => Promise<CollectionFileAnswer>) => {
    if (doing || !facts) return;
    setDoing(what);
    try {
      const { done, refused, file } = await act();
      const name = `“${displayName(c)}”`;
      if (refused)
        toast(`Could not save ${name}`, undefined, { description: [noFileWords(refused)] });
      if (!done) return;
      const found = foundWords(file);
      if (what === "save") {
        toast(`Saved ${name}`, undefined, { description: found });
        p.onClose();
      } else if (found.length > 0)
        toast(`${name} is on its way`, undefined, { description: found });
    } catch (e) {
      toast(`Could not save “${displayName(c)}”: ${errorText(e)}`);
    } finally {
      setDoing(null);
    }
  };

  const share = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    void run("share", () => out.share(wanted, { x: r.left + r.width / 2, y: r.bottom }));
  };
  useEffect(() => () => void out.ready(null).catch(() => {}), [out]);

  const pictures = useMemo(
    () => items.flatMap((item) => p.mediaOf(item, "card", "small") ?? []).slice(0, SHOWN),
    [items, p.mediaOf],
  );
  const empty = facts !== null && facts.items + facts.leftOut.places === 0;
  const making = doing === "save" || doing === "drag" || doing === "share";
  return (
    <>
      <SmallFile
        pictures={pictures}
        label={`${displayName(c)}, as a file. Drag it to where it should go.`}
        held={doing === "drag"}
        wants={JSON.stringify(wanted)}
        onNear={() => {
          if (facts && !empty && facts.byteSize < AHEAD_BYTES)
            void out.ready(wanted).catch(() => {});
        }}
        onDrag={(grab) => void run("drag", () => out.dragOut(wanted, grab))}
      />
      {facts && facts.notes > 0 ? (
        <Choice
          label="Include notes"
          of={`on ${plural(facts.notes, "item")}`}
          on={notes}
          set={setNotes}
        />
      ) : null}
      {facts && facts.details > 0 ? (
        <Choice
          label="Include details"
          of={`on ${plural(facts.details, "item")}`}
          on={details}
          set={setDetails}
        />
      ) : null}
      {facts && facts.descriptions > 0 ? (
        <Choice
          label="Include descriptions"
          of={`on ${plural(facts.descriptions, "item")}`}
          on={descriptions}
          set={setDescriptions}
        />
      ) : null}
      {facts && facts.places > 0 ? (
        <Choice
          label="Include places"
          of={`in ${plural(facts.places, "picture")}`}
          more={places ? null : placesStay(facts.leftOut)}
          on={places}
          set={setPlaces}
        />
      ) : null}
      <p className="sq-file-panel-words">
        {goesAlong(wanted.places)}
        {facts ? <span>{staysWords(facts)}</span> : null}
      </p>
      <div className="sq-file-panel-end">
        <p aria-live="polite">
          {failed ? (
            <span>{failed}</span>
          ) : facts === null ? (
            <span>{plural(c.itemCount, "item")}</span>
          ) : empty ? (
            <span>{noFileWords("nothing_to_save")}</span>
          ) : (
            <>
              <span>{sizeWords(facts, wanted.places)}</span>
              {isLarge(facts) ? <span>{LARGE}</span> : null}
            </>
          )}
        </p>
        <Button
          aria-disabled={making || !facts || empty || undefined}
          onClick={(e) => e.detail <= 1 && !empty && share(e.currentTarget)}
        >
          Share…
        </Button>
        <Button
          ref={p.save}
          variant="ink"
          aria-disabled={making || !facts || empty || undefined}
          onClick={(e) => e.detail <= 1 && !empty && void run("save", () => out.save(wanted))}
        >
          {doing === "save" ? "Saving…" : "Save…"}
        </Button>
      </div>
    </>
  );
}

function Choice(p: {
  label: string;
  of: string;
  more?: string | null;
  on: boolean;
  set(on: boolean): void;
}): ReactElement {
  const id = useId();
  return (
    <div className="sq-file-panel-choice">
      <span>
        <span id={id}>{p.label}</span> <small id={`${id}-of`}>{p.of}</small>
        {p.more ? <small id={`${id}-more`}>{p.more}</small> : null}
      </span>
      <Switch
        aria-labelledby={id}
        aria-describedby={p.more ? `${id}-of ${id}-more` : `${id}-of`}
        checked={p.on}
        onCheckedChange={p.set}
      />
    </div>
  );
}

/** The file as it will lie in a folder, and the handle it is dragged by. */
function SmallFile(p: {
  pictures: readonly string[];
  label: string;
  held: boolean;
  /** Another one for every other file. */
  wants: string;
  onNear(): void;
  onDrag(grab: { x: number; y: number }): void;
}): ReactElement {
  const [near, setNear] = useState(false);
  const ready = useEvent(p.onNear);
  // biome-ignore lint/correctness/useExhaustiveDependencies: again for every other file.
  useEffect(() => {
    if (!near) return;
    const timer = setTimeout(ready, NEAR_MS);
    return () => clearTimeout(timer);
  }, [near, p.wants, ready]);
  const press = useRef<{ x: number; y: number } | null>(null);
  const letGo = () => {
    press.current = null;
  };
  const onMove = (e: ReactPointerEvent<HTMLElement>) => {
    const from = press.current;
    if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) < DRAG_PX) return;
    letGo();
    const r = e.currentTarget.getBoundingClientRect();
    p.onDrag({ x: (from.x - r.left) / r.width, y: (from.y - r.top) / r.height });
  };
  return (
    <div className="sq-file-panel-place">
      <div
        role="img"
        aria-label={p.label}
        className="sq-file-panel-page"
        data-held={p.held || undefined}
        onPointerEnter={() => setNear(true)}
        onPointerLeave={() => setNear(false)}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          press.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerMove={onMove}
        onPointerUp={letGo}
        onPointerCancel={letGo}
      >
        {[0, 1, 2].map((column) => (
          <div key={column}>
            {p.pictures
              .filter((_, at) => at % 3 === column)
              .map((src) => (
                <img key={src} src={src} alt="" draggable={false} />
              ))}
          </div>
        ))}
      </div>
    </div>
  );
}
