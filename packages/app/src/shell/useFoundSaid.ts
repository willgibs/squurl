// What a search found, said once it rests: how many there are, or that there is nothing. The page
// shows it at once; a person who does not see the page would otherwise hear nothing at all.
import { useEffect, useRef } from "react";
import { noResultsTitle, plural } from "./messages.ts";
import type { LibraryRows } from "./useLibraryRows.ts";
import type { LibraryView } from "./useLibraryView.ts";

export function useFoundSaid(o: {
  view: LibraryView;
  rows: LibraryRows;
  /** What the line over the cards says of them, where they only come closest. */
  near: string | null;
  /** That line is still on its way. */
  waits: boolean;
  announce(text: string): void;
}): void {
  const { view: at, rows, near, waits, announce } = o;
  const { text, kinds, chips, rests } = at.search;
  const asked = JSON.stringify([text, kinds, chips]);
  const last = useRef<{ view: string; asked: string } | null>(null);
  const { state, total } = rows.status;
  // Of a picture that is still being read, its own line speaks.
  const like = at.like && rows.likeAnswer;
  const reads = like?.state === "pending";
  // Beside those like it stands the picture asked about, which was not looked for.
  const found = like && total > 0 ? like.got : total;
  const settled = rests && rows.answered && state === "ready" && !waits && !reads;
  useEffect(() => {
    if (!settled) return;
    const was = last.current;
    last.current = { view: at.view, asked };
    // Another place says itself; so does the library as it opens.
    if (!was || was.view !== at.view || was.asked === asked) return;
    const said = found > 0 ? plural(found, "item") : noResultsTitle(text);
    announce(near ? `${near} ${said}` : said);
  }, [settled, asked, at.view, found, text, near, announce]);
}
