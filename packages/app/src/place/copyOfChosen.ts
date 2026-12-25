import type { HostServices } from "../host.ts";
import { offeredCopy } from "../shell/copyWords.ts";
import type { OfferedCopy } from "../shell/States.tsx";

export type CopiesHost = Pick<HostServices, "libraryCopies" | "openLibraryCopy">;

/**
 * After a library that a person chose was refused: the newest whole copy of it, when it is one of
 * theirs and damaged. Null for every other reason, of which the host has no copies to offer.
 */
export async function copyOfChosen({
  libraryCopies,
  openLibraryCopy,
}: CopiesHost): Promise<OfferedCopy | null> {
  if (!libraryCopies || !openLibraryCopy) return null;
  const [newest] = await libraryCopies(true).catch(() => []);
  if (!newest) return null;
  return offeredCopy(newest, () => openLibraryCopy(newest.date, true));
}
