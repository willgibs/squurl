// What the focused view shows for a save with no picture (lane KC2, R10-4), set as type on the bare
// ground: a note's words, a link's address with Open Link, a file's type and name with the host's
// verbs. Each says only what the Inspector's label beside it does not; `alone`, with the label
// hidden, it says its title and facts too. The words come from focusPage.ts.
import { Button, Glass, Icon } from "@squurl/ui";
import { FileText } from "lucide-react";
import { type CSSProperties, type ReactElement, useEffect, useState } from "react";
import type { OpensIn } from "../host.ts";
import type { FocusPage } from "./focusPage.ts";
import { AddressLink } from "./InspectorSource.tsx";
import { cleanName } from "./labels.ts";
import { NoteField } from "./NoteField.tsx";
import { openFileWords } from "./playWords.ts";

/** The host's verbs for a file; each is absent where the host has none (a browser). */
export interface PageFile {
  open?: (() => void) | undefined;
  app?: (() => Promise<OpensIn>) | undefined;
  reveal?: (() => void) | undefined;
}

/** One press per click: the second click of a double click is not another. */
export const once = (act: () => void) => (e: { detail: number }) => {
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

/** Past this a note is reading, not a line or two: its type steps down. */
const LONG_NOTE = 600;

/**
 * A note's own lines, large. Given `edit` they are a field (lane IN1): the words show once, here,
 * where they are read, and are edited in place; the Inspector has no Note for a note.
 */
export function NotePage(p: {
  page: Extract<FocusPage, { kind: "note" }>;
  alone: boolean;
  edit?: PageNote | undefined;
}): ReactElement {
  const { title, lines } = p.page;
  return (
    <article
      className="sq-focus-page"
      data-kind="note"
      data-long={lines.join("\n").length > LONG_NOTE || undefined}
    >
      {p.alone && title ? <h2 className="sq-focus-page-title">{title}</h2> : null}
      {p.edit ? (
        <NoteField
          stored={p.edit.text}
          itemKey={p.edit.key}
          onSave={p.edit.onSave}
          className="sq-focus-page-text sq-focus-page-field"
          placeholder="Add a note"
          label="Note"
        />
      ) : lines.length > 0 ? (
        <p className="sq-focus-page-text">{lines.join("\n")}</p>
      ) : null}
    </article>
  );
}

/** Get Picture for the link that is open. */
export interface PagePicture {
  /** Its page is visited: "alone" was asked for here and is stopped here; "among" others is not. */
  visiting: "alone" | "among" | null;
  /** Why it has none although it was asked for, in a sentence. */
  why: string | undefined;
  get(): void;
  stop(): void;
}

/**
 * A link with no picture: its address, the site in ink and the path quiet, Open Link and Get Picture.
 * What becomes of the visit is said in a line under them that has its place from the start, so
 * nothing moves as it comes; the picture itself takes the page's place.
 */
export function LinkPage(p: {
  page: Extract<FocusPage, { kind: "link" }>;
  alone: boolean;
  onOpen(url: string): void;
  picture?: PagePicture | undefined;
}): ReactElement {
  const { url, parts, title } = p.page;
  const { picture } = p;
  const visiting = picture?.visiting ?? null;
  const length = parts.join("/").length;
  return (
    <article className="sq-focus-page" data-kind="link">
      {title && (p.alone || !url) ? <h2 className="sq-focus-page-title">{title}</h2> : null}
      {url ? (
        <>
          <p
            className="sq-focus-page-display"
            data-step={length > 60 ? "3" : length > 32 ? "2" : undefined}
          >
            <AddressLink
              url={url}
              tip={cleanName(url, 512)}
              parts={parts}
              className="sq-focus-page-address"
              wide
              above
            />
          </p>
          <div className="sq-focus-page-verbs">
            <Button variant="neutral" onClick={once(() => p.onOpen(url))}>
              Open Link
            </Button>
            {picture ? (
              <Button
                variant="neutral"
                className="sq-focus-page-get"
                disabled={visiting === "among"}
                onClick={once(visiting === "alone" ? picture.stop : picture.get)}
                onKeyDown={(e) => {
                  // A key held down is one press, not a start and a stop in turn.
                  if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
                }}
              >
                <span data-off={visiting === "alone" ? "" : undefined}>Get Picture</span>
                <span data-off={visiting === "alone" ? undefined : ""}>Stop</span>
              </Button>
            ) : null}
          </div>
          {picture ? (
            <p className="sq-focus-page-said">
              {visiting ? (
                <>
                  Visiting <bdi>{parts[0]}</bdi>…
                </>
              ) : (
                picture.why
              )}
            </p>
          ) : null}
        </>
      ) : null}
    </article>
  );
}

/** "Open in Preview", or "Open in Default App" until the app's name has come; null without the verb,
 * and for a file that is not opened from Squurl. */
export function useOpenWords({ open, app: appOf }: PageFile): string | null {
  const [app, setApp] = useState<OpensIn | undefined>(undefined);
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
  return openFileWords(!!open, app);
}

/** Over a PDF's first picture, where the PDF itself does not open: that, and the way to it. */
export function PdfPanel(p: { why: string; file: PageFile; style: CSSProperties }): ReactElement {
  const { open } = p.file;
  const words = useOpenWords(p.file);
  return (
    <Glass material="overlay" shape="float" className="sq-focus-failed" style={p.style}>
      <div className="sq-focus-failed-said" role="status">
        <Icon icon={FileText} size={24} />
        <p className="sq-focus-failed-title">{p.why}.</p>
      </div>
      {words && open ? (
        <Button variant="neutral" size="sm" onClick={once(open)}>
          {words}
        </Button>
      ) : null}
    </Glass>
  );
}

/** A file with no preview: its type large, its name, and the host's verbs. */
export function FilePage(p: {
  page: Extract<FocusPage, { kind: "file" }>;
  alone: boolean;
  file: PageFile;
  /** Why there is nothing to see, where that is known. */
  why?: string | undefined;
}): ReactElement {
  const { open, reveal } = p.file;
  const words = useOpenWords(p.file);
  const { name, type, facts } = p.page;
  return (
    <article className="sq-focus-page" data-kind="file">
      {type ? (
        <p className="sq-focus-page-display" data-quiet="" aria-hidden="true">
          {type}
        </p>
      ) : null}
      <h2 className="sq-focus-page-title">{name}</h2>
      {p.why ? <p className="sq-focus-page-facts">{p.why}</p> : null}
      {p.alone && facts ? <p className="sq-focus-page-facts">{facts}</p> : null}
      {(words && open) || reveal ? (
        <div className="sq-focus-page-verbs">
          {words && open ? (
            <Button variant="neutral" onClick={once(open)}>
              {words}
            </Button>
          ) : null}
          {reveal ? (
            <Button variant="neutral" onClick={once(reveal)}>
              Show in Finder
            </Button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
