// What a drop, a paste, Add and opened files do: they save what came in, and say so once.
import type { CollectionID } from "@squurl/api/types";
import { type CoreClient, newBatchId } from "@squurl/core-client";
import {
  type AddReport,
  addFiles,
  addLinks,
  addPaths,
  type IngestFile,
  type IngestLink,
  type MissingFiles,
} from "@squurl/data";
import type { HostFiles } from "../host.ts";
import { addedToasts, withMissing } from "./addedWords.ts";
import type { DropInto } from "./dropIn.ts";
import { errorText } from "./messages.ts";
import type { Given, IntakeOptions, Saved } from "./useIntake.tsx";
import type { Toasts } from "./useUndoLog.ts";

/** What came in, with what the window was as it came. */
export interface Came {
  files?: readonly IngestFile[] | undefined;
  links?: readonly IngestLink[] | undefined;
  /** The host's own answer, asked for as it came. */
  named: Promise<HostFiles> | null;
  /** When it came, for the files found again since. */
  before: number;
  /** Its collection lit up under the pointer, and is not just the one that is open. */
  isAimed?: boolean | undefined;
}

export interface SaveOptions {
  real: CoreClient;
  files: MissingFiles | null;
  toast: IntakeOptions["toast"];
  bringIn(given: Given): void;
  opensFiles: boolean;
}

/** Saves what came in. Null when nothing was: it was refused by `fits`, or failed and was said. */
export async function save(
  { real, files, toast, bringIn, opensFiles }: SaveOptions,
  { files: dropped = [], links: pageLinks = [], named: answer, before, isAimed }: Came,
  collectionId?: CollectionID,
  fits: (count: number) => boolean = () => true,
): Promise<Saved | null> {
  let fromFiles: AddReport | null = null;
  let fromLinks: AddReport | null = null;
  try {
    let named = answer && (await answer);
    const sent = opensFiles ? (named?.collections ?? []) : [];
    if (named && sent.length > 0) {
      // One at a time, and it opens by itself: what came beside it goes its own way.
      const { done, folders, ...rest } = named;
      const paths = rest.paths.filter((path) => !sent.includes(path));
      const isOne = sent.length === 1 && !folders?.length;
      const goesOn = paths.length > 0 || rest.missing !== undefined;
      // The copies made of all of them go together, once nobody reads one any more.
      let readers = Number(isOne) + Number(goesOn);
      const read = () => {
        readers--;
        if (readers <= 0) done?.();
      };
      if (isOne) bringIn({ paths: sent, joins: isAimed ? collectionId : undefined, taken: read });
      else toast("Open a collection file by itself, one at a time");
      if (!goesOn) {
        if (!isOne) read();
        return null;
      }
      named = { ...rest, paths, collections: [], ...(folders ? { folders } : {}), done: read };
    }
    if (named?.folders?.length) {
      // On a board as well: a folder goes into the library, with what came beside it.
      bringIn({ paths: named.paths, ...(collectionId ? { into: collectionId } : {}) });
      named.done?.();
      return null;
    }
    const links = named?.links ?? (named ? [] : pageLinks);
    const count = named ? named.paths.length || links.length : dropped.length || links.length;
    if (!fits(count)) {
      named?.done?.();
      return null;
    }
    const batchId = newBatchId();
    if (named && named.paths.length > 0) {
      try {
        const { paths, source, collections, unsupported } = named;
        const options = { collectionId, source, batchId, collections, unsupported };
        fromFiles = await addPaths(real, paths, options);
      } finally {
        named.done?.();
      }
    } else if (dropped.length > 0) {
      fromFiles = await addFiles(real, dropped, { collectionId, batchId });
    }
    if (links.length > 0 && !fromFiles)
      fromLinks = await addLinks(real, links, { collectionId, batchId });
    fromFiles = withMissing(fromFiles, named?.missing);
  } catch (e) {
    toast(`Could not add: ${errorText(e)}`);
    return null;
  }
  // Adding the same file as a save whose file is missing puts it back: such a duplicate is asked
  // about again, and one found since the add began is said as found, not as a duplicate.
  if (files && fromFiles) {
    await files.recheck(fromFiles.duplicates.map((d) => d.id).filter((id) => files.isMissing(id)));
    const duplicates = fromFiles.duplicates.filter((d) => !files.foundSince(d.id, before));
    fromFiles = { ...fromFiles, duplicates };
  }
  return { files: fromFiles, links: fromLinks };
}

/** Saves what came in and says so, once. */
export async function add(
  o: SaveOptions & Pick<IntakeOptions, "samplesOpen" | "toasts" | "showOwn" | "pictures">,
  came: Came,
  /** The collection it goes into; none of the samples', which are not the person's. */
  into: DropInto | null,
): Promise<void> {
  const { real, samplesOpen, toast, toasts, showOwn, pictures } = o;
  const saved = await save(o, came, into?.id);
  if (!saved) return;
  // Said for what shows as the add ends: the samples may have opened or gone since.
  const yours = samplesOpen();
  const said = addedToasts(saved.files, saved.links, yours ? null : into, yours);
  if (said?.show) {
    const ids = said.show;
    offerShow(toasts, said.title, said.description, () =>
      showOwn("all", { show: ids[0], select: ids }),
    );
  } else if (said) {
    const also = saved.files ? undefined : pictures(saved.links?.added ?? []);
    toast(said.title, said.undo, { on: real, description: said.description, also });
  }
}

/** A toast whose Show acts once (a double click goes there once), after which it goes. */
function offerShow(
  toasts: Toasts,
  title: string,
  description: readonly string[] | undefined,
  onShow: () => void,
): void {
  let shown = false;
  const id = toasts.add({
    title,
    ...(description ? { description } : {}),
    actionProps: {
      children: "Show",
      onClick: () => {
        if (shown) return;
        shown = true;
        toasts.close(id);
        onShow();
      },
    },
  });
}
