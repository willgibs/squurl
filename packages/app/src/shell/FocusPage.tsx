// What the focused view shows for a save with no picture (lane KC2, R10-4): a note set as a page,
// a link as a raised card with Open link, a file as FV1's and MF1's panel with Open in and Show in
// Finder. The words come from focusPage.ts; the stage places these in the room left of the
// Inspector.
import { Button, Glass, Icon } from "@squurl/ui";
import { type CSSProperties, type ReactElement, useEffect, useState } from "react";
import type { FocusPage } from "./focusPage.ts";
import { openFileWords } from "./messages.ts";
import { NoteField } from "./NoteField.tsx";
import { KIND_ICONS } from "./ShellToolbar.tsx";

/** The host's verbs for a file; each is absent where the host has none (a browser). */
export interface PageFile {
  open?: (() => void) | undefined;
  app?: (() => Promise<string | null>) | undefined;
  reveal?: (() => void) | undefined;
}

/** One press per click: the second click of a double click is not another. */
const once = (act: () => void) => (e: { detail: number }) => {
  if (e.detail <= 1) act();
};

/** A note's words to edit on its page: the record's own text and where a change is saved. */
export interface PageNote {
  /** The note as stored, "" for none. */
  text: string;
  /** The record: a new one starts afresh. */
  key: string;
  onSave(note: string | null): Promise<void>;
}

/**
 * A note set as a page on the raised surface: its title, then its own lines. Given `edit`, the
 * lines are a field (lane IN1): the words show once, here, where they are read, and are edited in
 * place; the Inspector has no Note for a note.
 */
export function NotePage(p: {
  page: Extract<FocusPage, { kind: "note" }>;
  edit?: PageNote | undefined;
}): ReactElement {
  return (
    <article className="sq-focus-page" data-kind="note">
      {p.page.title ? <h2 className="sq-focus-page-title">{p.page.title}</h2> : null}
      {p.edit ? (
        <NoteField
          stored={p.edit.text}
          itemKey={p.edit.key}
          onSave={p.edit.onSave}
          className="sq-focus-page-text sq-focus-page-field"
          placeholder="Add a note"
          label="Note"
        />
      ) : p.page.lines.length > 0 ? (
        <p className="sq-focus-page-text">{p.page.lines.join("\n")}</p>
      ) : null}
    </article>
  );
}

/** A link with no picture: the site, the title, the address and Open link. */
export function LinkCard(p: {
  page: Extract<FocusPage, { kind: "link" }>;
  onOpen(url: string): void;
}): ReactElement {
  const { page } = p;
  return (
    <article className="sq-focus-page" data-kind="link">
      {page.site ? (
        <div className="sq-focus-page-site">
          <span className="sq-focus-page-tile" aria-hidden="true">
            {page.letter}
          </span>
          <span>{page.site}</span>
        </div>
      ) : null}
      <h2 className="sq-focus-page-title">{page.title}</h2>
      {page.address ? <p className="sq-focus-page-address">{page.address}</p> : null}
      {page.url ? (
        <div>
          <Button variant="neutral" size="sm" onClick={once(() => page.url && p.onOpen(page.url))}>
            Open Link
          </Button>
        </div>
      ) : null}
    </article>
  );
}

/** A file with no preview: FV1's panel, naming the file and its facts, with the host's verbs. */
export function FilePanel(p: {
  page: Extract<FocusPage, { kind: "file" }>;
  file: PageFile;
  style: CSSProperties;
}): ReactElement {
  const { open, app: appOf, reveal } = p.file;
  // The app's name arrives after `defaultApp` answers: "Open in Default App" until then.
  const [app, setApp] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let gone = false;
    setApp(undefined);
    appOf?.()
      .then((name) => !gone && setApp(name))
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [appOf]);
  const words = openFileWords(!!open, app);
  return (
    <Glass
      material="overlay"
      shape="float"
      className="sq-focus-failed sq-focus-file"
      style={p.style}
    >
      <div className="sq-focus-failed-said">
        <Icon icon={KIND_ICONS.file} size={24} />
        <p className="sq-focus-failed-title">{p.page.name}</p>
        {p.page.facts ? <p className="sq-focus-file-facts">{p.page.facts}</p> : null}
      </div>
      {(words && open) || reveal ? (
        <div className="sq-focus-file-actions">
          {words && open ? (
            <Button variant="neutral" size="sm" onClick={once(open)}>
              {words}
            </Button>
          ) : null}
          {reveal ? (
            <Button variant="neutral" size="sm" onClick={once(reveal)}>
              Show in Finder
            </Button>
          ) : null}
        </div>
      ) : null}
    </Glass>
  );
}
