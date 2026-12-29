// A collection saved as a file, as somebody looks around in it: a page over the window, with what it is
// called, how much it holds and what of it is no news above its cards, a way back, and Add to Library.
// It is made of parts that change nothing, on a core of its own that only reads (HostServices.opened).
//
// Its pictures are made while one looks. Until one is there its card stands at its own shape in the color
// its sender saw, without a name: thirty names that go again after a second are restless.
import type { Collection, CollectionID, Item, ItemID } from "@squurl/api/types";
import { duration, prefersReducedMotion } from "@squurl/tokens";
import { Button, Glass, Icon, modalOver, Popover, PopoverContent, PopupLayer } from "@squurl/ui";
import { ChevronLeft } from "lucide-react";
import {
  type ReactElement,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { CollectionPicturesContext } from "../collections/CollectionPicture.tsx";
import { type GridHandle, MasonryGrid } from "../grid/index.ts";
import type { OpenedCollection } from "../host.ts";
import type { AddTo, OpenedFile } from "../moves/store.ts";
import { playsOf } from "../plays.ts";
import { CollectionHead } from "../shell/CollectionHead.tsx";
import { cardWordsOf, noteHeightOf, PAGE_RULE, plainHeight } from "../shell/cardWords.tsx";
import type { DropInto } from "../shell/dropIn.ts";
import { waitingForRows } from "../shell/firstFrame.ts";
import { GAP, HEAD_ROOM, PAD } from "../shell/gridRoom.ts";
import { useEvent, useLibrary } from "../shell/hooks.ts";
import { take } from "../shell/keys.ts";
import { pagesOf, useColumns } from "../shell/LibraryPage.tsx";
import { spokenLabel } from "../shell/labels.ts";
import { useMedia, usePageMedia } from "../shell/media.ts";
import { errorText } from "../shell/messages.ts";
import { StageLayer } from "../shell/StageLayer.tsx";
import { ErrorState, LoadingState } from "../shell/States.tsx";
import { stageKey } from "../shell/stageKeys.ts";
import { useInputKind } from "../shell/useInputKind.ts";
import { useLibraryRows } from "../shell/useLibraryRows.ts";
import type { FileCheck } from "../shell/useMissingFiles.ts";
import { useStage } from "../shell/useStage.ts";
import type { UndoLog } from "../shell/useUndoLog.ts";
import { type CardSize, collectionView, queryFor } from "../shell/views.ts";
import { allIn, factsOf, outOf, whereWords } from "./words.ts";

export interface OpenedPageProps {
  file: OpenedFile;
  /** What is in it, the same for as long as the page stands. */
  collection: OpenedCollection;
  size: CardSize;
  /** The collection it was dropped on, while the library has it: what is in it goes there. */
  joins: DropInto | undefined;
  /** It comes in place of another one's page, on whose ground it stands. */
  over: boolean;
  /** It is on its way out: what is behind it is in use already. */
  leaving: boolean;
  /** It is out of sight. */
  onLeft(): void;
  undo: UndoLog;
  announce(text: string): void;
  onAdd(to?: AddTo): void;
  /** All of it is in this collection of the library: that shows in place of the page. */
  onShow(collection: CollectionID): void;
  /** The question where it goes is put away. */
  onDontAsk(): void;
  /** Back to the library. */
  onLeave(): void;
}

/** Its files are its own, just taken out of it: none is missing. */
const FILES: FileCheck = {
  missing: new Set(),
  isMissing: () => false,
  refused() {},
  files: () => null,
  own: null,
};
// It holds no kept searches, and its session does not answer for them.
const QUIET = { countInbox: false, keptSearches: false };
const NO_ROOM = () => 0;
/** The second click of a double click is not another press. */
const once = (act: () => void) => (e: { detail: number }) => e.detail <= 1 && act();

export function OpenedPage(p: OpenedPageProps): ReactElement {
  const { file, collection: of, size, joins, leaving, announce } = p;
  const { move, adding } = file;
  const { client } = of;
  const page = useRef<HTMLElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const grid = useRef<GridHandle<ItemID, Item> | null>(null);
  const { store, snap } = useLibrary(client, QUIET);
  const mediaOf = useMedia(of, store);
  const pageMedia = usePageMedia(of, store);
  const pictures = useMemo(
    // No search is kept in a file.
    () => ({ pictures: store?.pictures ?? null, searches: null, mediaOf }),
    [store, mediaOf],
  );

  // ------------------------------------------------------------ what shows of it

  const collections = snap?.collections ?? [];
  const [inside, setInside] = useState<CollectionID | null>(null);
  const own = collections.find((c) => c.parentId === undefined);
  const shown = collections.find((c) => c.id === inside);
  // What it is called and how much it holds is known before its library is there.
  const head =
    shown ??
    own ??
    ({ id: "opened", name: move.names[0] ?? "", itemCount: move.collection?.items } as Collection);
  const query = useMemo(
    // All in it is the file's own.
    () => queryFor(inside ? collectionView(inside) : "all", ""),
    [inside],
  );
  const rows = useLibraryRows({
    client,
    store,
    grid,
    query,
    searched: "",
    like: null,
    files: FILES.files,
  });
  const { status, error } = rows;
  const columns = useColumns(area, size, "library");
  const [headRoom, setHeadRoom] = useState(HEAD_ROOM);
  const options = useMemo(() => ({ gap: GAP, padding: PAD, paddingTop: headRoom }), [headRoom]);
  const imageOf = useCallback((r: Item) => mediaOf(r, "card", size), [mediaOf, size]);
  const plays = useCallback((r: Item) => playsOf(r, mediaOf), [mediaOf]);
  const wordsOf = useCallback((r: Item) => cardWordsOf(r, size, false), [size]);

  // --------------------------------------------------------------- one item large

  const stage = useStage({ client, store, grid, mediaOf, size, files: FILES.files, announce });
  const large = stage.id !== null;
  const focusByKey = useInputKind(page);

  const { onLeave } = p;
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    const el = page.current;
    if (!el || leaving || e.defaultPrevented || modalOver(el)) return;
    if (large) {
      stageKey(e, { stage, focusByKey });
      return;
    }
    // A question that stands open has Escape first.
    if (e.key !== "Escape" || e.repeat || file.asks) return;
    take(e);
    onLeave();
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", listen, { capture: true });
    return () => window.removeEventListener("keydown", listen, { capture: true });
  }, []);

  const onLeft = useEvent(p.onLeft);
  useEffect(() => {
    if (!leaving) return;
    const first = prefersReducedMotion() ? duration.reduced : duration.hoverOut;
    const timer = setTimeout(onLeft, first + duration.crossfade + 20);
    return () => clearTimeout(timer);
  }, [leaving, onLeft]);

  // The keys go into the page as it comes, and to its cards once they are there. The first card is no
  // reason to scroll: in a low window the name would be gone from the start.
  useLayoutEffect(() => page.current?.focus({ preventScroll: true }), []);
  const landed = useRef(false);
  const onLoaded = () => {
    if (landed.current) return;
    landed.current = true;
    if (document.activeElement === page.current) grid.current?.focus(true);
  };

  const add = useRef<HTMLElement>(null);
  const toAdd = useRef<HTMLButtonElement>(null);
  const join = useRef<HTMLButtonElement>(null);
  const { asks } = file;
  const all = allIn(move, joins?.id);
  const addWords = joins ? `Add to ${joins.name}` : "Add to Library";
  const [first] = asks ?? [];
  // It says what it said while it goes.
  const asked = useRef(first && whereWords(move, [first]));
  if (first) asked.current = whereWords(move, [first]);

  return (
    <PopupLayer.Provider value="modal">
      <section
        ref={page}
        className="sq-opened"
        role="dialog"
        aria-modal="true"
        aria-label={`${head.name}, a collection saved as a file`}
        data-sq-modal=""
        // Nothing is ringed until a key is used: it was opened from somewhere else (useInputKind.ts).
        data-by-pointer=""
        data-over={p.over ? "" : undefined}
        data-leaving={leaving ? "" : undefined}
        inert={leaving}
        tabIndex={-1}
      >
        <span className="sq-opened-drag" data-drag-region="" aria-hidden="true" />
        <div ref={area} className="sq-opened-area" inert={large}>
          <CollectionPicturesContext value={pictures}>
            <CollectionHead
              key={inside ?? "file"}
              c={head}
              collections={collections}
              total={status.state === "ready" && !error ? status.total : null}
              narrowed={false}
              facts={inside ? undefined : factsOf(move)}
              onOpen={(c) => {
                setInside(c.parentId === undefined ? null : c.id);
                // The link pressed goes with the page it was on.
                requestAnimationFrame(() => grid.current?.focus(true));
              }}
              area={area}
              onRoom={setHeadRoom}
            >
              {inside ? null : outOf(move) || null}
            </CollectionHead>
          </CollectionPicturesContext>
          <MasonryGrid<ItemID, Item>
            key={inside ?? "file"}
            ref={grid}
            className="sq-shell-grid"
            source={rows.source}
            columns={columns}
            options={options}
            imageOf={imageOf}
            labelOf={spokenLabel}
            wordsOf={wordsOf}
            plainHeight={plainHeight(size, false)}
            textHeight={noteHeightOf(size, false)}
            pageRule={PAGE_RULE[size]}
            pagesOf={pagesOf}
            playsOf={plays}
            aria-label={`What is in ${head.name}`}
            onProgress={rows.onProgress}
            onLoaded={onLoaded}
            onError={rows.onError}
            onOpen={(id) => stage.open(id)}
          />
          {error ? (
            <ErrorState message={errorText(error)} onRetry={rows.retry} />
          ) : waitingForRows(status) ? (
            <LoadingState />
          ) : null}
        </div>
        <div className="sq-opened-bar" inert={large}>
          <Button variant="glass" onClick={once(onLeave)} aria-keyshortcuts="Escape">
            <Icon icon={ChevronLeft} />
            Library
          </Button>
          <Glass ref={add} className="sq-opened-add">
            {joins && !all ? (
              <Button
                variant="quiet"
                aria-disabled={adding || undefined}
                onClick={once(() => !adding && p.onAdd({ asNew: true }))}
              >
                Make a New One
              </Button>
            ) : null}
            <Button
              ref={toAdd}
              variant="ink"
              aria-disabled={adding || undefined}
              aria-haspopup={
                !all && !joins && move.collection?.sameName?.length ? "dialog" : undefined
              }
              title={joins && !all && !adding ? addWords : undefined}
              onClick={once(() => {
                if (adding) return;
                if (all) p.onShow(all);
                else p.onAdd(joins && { into: joins.id });
              })}
            >
              <span>{adding ? "Adding…" : all ? "Show Collection" : addWords}</span>
            </Button>
          </Glass>
        </div>
        <Popover
          open={first !== undefined}
          onOpenChange={(open) => {
            if (!open) p.onDontAsk();
          }}
        >
          <PopoverContent
            align="end"
            side="bottom"
            className="sq-opened-question"
            anchor={() => add.current}
            initialFocus={join}
            finalFocus={toAdd}
            title={asked.current?.title ?? ""}
          >
            <p>{asked.current?.text}</p>
            <Button onClick={once(() => p.onAdd({ asNew: true }))}>Make a New One</Button>
            <Button
              ref={join}
              variant="ink"
              onClick={once(() => first && p.onAdd({ into: first.id }))}
            >
              Add to It
            </Button>
          </PopoverContent>
        </Popover>
        <StageLayer
          stage={stage}
          grid={grid}
          mediaOf={mediaOf}
          pageMedia={pageMedia}
          foundOn={undefined}
          size={size}
          files={FILES}
          room={0}
          openingRoom={NO_ROOM}
          openFile={undefined}
          defaultApp={undefined}
          onReveal={undefined}
          onKeepInSight={undefined}
          isTooLarge={undefined}
          onTrash={() => {}}
          onDragOut={undefined}
          pictures={undefined}
          undo={p.undo}
          announce={announce}
        />
      </section>
    </PopupLayer.Provider>
  );
}
