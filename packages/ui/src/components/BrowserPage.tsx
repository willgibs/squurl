import { Globe, Info } from "lucide-react";
import { type ReactElement, type Ref, useId, useLayoutEffect, useRef } from "react";
import type { AgentsNotice } from "./AgentsPage.tsx";
import { AppTile } from "./AppTile.tsx";
import { Button } from "./Button.tsx";
import { Switch } from "./Switch.tsx";
import { cleanUntrustedText, tileLetter } from "./untrusted.ts";
import { Icon } from "./util.tsx";
import { lastUsed, timeOfDay } from "./when.ts";

/** One browser on this Mac as the core lists it (`extension.browsers`). */
export interface BrowserView {
  id: string;
  /** The browser's own name, from the core's fixed list ("Google Chrome"). */
  name: string;
  /** Address of its own icon. Absent, its letter stands. */
  icon?: string | undefined;
  enabled: boolean;
  /** The last time the extension connected from this browser; absent when it never has. */
  extensionSeenAt?: string | undefined;
  /** The last save that arrived from this browser; absent when none has. */
  lastSaveAt?: string | undefined;
}

export interface BrowserPageProps {
  /** The page heading, where focus starts. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** Until the first read answers, and when it fails, only the header shows. */
  status: "loading" | "ready" | "error";
  /** In the core's order; empty when no browser was found. */
  browsers: readonly BrowserView[];
  /** Per browser, the state a change on its way asks for. */
  changing?: ReadonlyMap<string, boolean> | undefined;
  /** No browser can be turned on or off: the note leads the page and every switch is still. */
  blocked?: { title: string; text: string } | undefined;
  /** "Show in Finder" in the note; absent where the host cannot show the app. */
  onShowApp?: (() => void) | undefined;
  onChange: (id: string, enabled: boolean) => void;
  /** Opens where the extension is; the row for it leads the page until a browser has connected. */
  onGetExtension?: (() => void) | undefined;
  /** "Look Again" on the panel for no browser: reads the list again; still until it answers. */
  onLookAgain?: (() => Promise<void> | void) | undefined;
  notices?: readonly AgentsNotice[];
  onDismissNotice?: (id: string) => void;
  now?: number;
  timeZone?: string | undefined;
}

/**
 * A browser's name from outside as a row shows it: cleaned, at the contract's own 64; a name that
 * nothing is left of reads "Unnamed browser".
 */
export function browserName(name: string): string {
  return cleanUntrustedText(name, 64) || "Unnamed browser";
}

/**
 * What a browser's row says (R11-4, w2 and w6), from what the core knows and nothing more: the
 * app cannot tell whether the extension is installed in a browser it has never heard from.
 */
export function browserLine(
  b: BrowserView,
  {
    now,
    timeZone,
    blocked = false,
  }: { now: number; timeZone?: string | undefined; blocked?: boolean },
): string {
  if (!b.enabled) {
    return b.extensionSeenAt
      ? "Extension installed · turned off"
      : `Off · the extension has never connected from ${browserName(b.name)}`;
  }
  if (!b.extensionSeenAt) {
    return "No extension found. Add it to this browser, then come back.";
  }
  // w6: the connected browser says why it cannot connect; one never seen keeps its own line.
  if (blocked) return "Cannot connect while Squurl runs from a temporary place";
  if (!b.lastSaveAt) return "Extension connected";
  const at = Date.parse(b.lastSaveAt);
  // A time that cannot be read says nothing about it (and would throw in timeOfDay).
  if (Number.isNaN(at)) return "Extension connected";
  const when = lastUsed(b.lastSaveAt, now, timeZone);
  // A time of day is today's: "today at 14:02". Other days as the Agents page writes them.
  const today = when === timeOfDay(at, timeZone);
  return `Extension connected · last saved ${today ? `today at ${when}` : when}`;
}

/** Off and never seen: the line that names the browser, whose name is set apart (R13-3 A). */
function offNeverSeen(b: BrowserView): boolean {
  return !b.enabled && !b.extensionSeenAt;
}

/**
 * Settings → Browser (board R11-4, w2 and w6): one row per browser the core finds, each with the
 * extension's switch. A switch shows a change only once the core confirms it, is still while the
 * change is on its way, and a refusal leaves it as it was (the host adds a notice). NOT BUILT:
 * "How to install" (there is no page to send a person to yet).
 */
export function BrowserPage(props: BrowserPageProps): ReactElement {
  const id = useId();
  const now = props.now ?? Date.now();
  const page = useRef<HTMLElement>(null);
  // A switch that becomes still (the app turned out to run from a temporary place) while it has
  // focus would drop focus to the page body: it goes to the heading, where the page starts.
  useLayoutEffect(() => {
    const a = document.activeElement;
    if (a instanceof HTMLButtonElement && a.disabled && page.current?.contains(a)) {
      page.current.querySelector<HTMLElement>("h1")?.focus();
    }
  });
  return (
    <section ref={page} className="sq-settings-page" aria-labelledby={id}>
      <header className="sq-settings-page-header">
        <h1 id={id} ref={props.headingRef} tabIndex={-1} className="sq-agents-title">
          Browser
        </h1>
        <p className="sq-agents-lede">
          Save images, links and pages from your browser with the Squurl extension. They arrive in
          your library.
        </p>
      </header>
      {(props.notices ?? []).map((n) => (
        <div key={n.id} className="sq-agents-panel sq-agents-banner" role="alert">
          <span className="sq-agents-grow">{n.text}</span>
          <Button variant="neutral" onClick={() => props.onDismissNotice?.(n.id)}>
            Dismiss
          </Button>
        </div>
      ))}
      {props.status !== "ready" ? null : (
        <>
          {props.blocked ? <PlaceNote {...props.blocked} onShow={props.onShowApp} /> : null}
          {props.browsers.length > 0 ? (
            <>
              {props.onGetExtension && !props.browsers.some((b) => b.extensionSeenAt) ? (
                <ExtensionRow onGet={props.onGetExtension} />
              ) : null}
              <h2 className="sq-agents-h2">Browsers on this Mac</h2>
              <ul className="sq-agents-panel sq-agents-list">
                {props.browsers.map((b) => (
                  <BrowserRow
                    key={b.id}
                    browser={b}
                    line={browserLine(b, {
                      now,
                      timeZone: props.timeZone,
                      blocked: !!props.blocked,
                    })}
                    turning={props.changing?.get(b.id)}
                    still={!!props.blocked}
                    onChange={props.onChange}
                  />
                ))}
              </ul>
              <p className="sq-browser-off">
                While a browser is off, the extension says so and saves nothing.
              </p>
            </>
          ) : (
            <NoBrowser onLookAgain={props.onLookAgain} />
          )}
        </>
      )}
    </section>
  );
}

/** The way to the extension, for a Mac where none has connected yet. */
function ExtensionRow({ onGet }: { onGet: () => void }): ReactElement {
  const id = useId();
  return (
    <div className="sq-agents-panel sq-browser-extension">
      <div className="sq-settings-row">
        <div className="sq-settings-row-text">
          <span className="sq-settings-row-title">The Squurl extension</span>
          <span id={id} className="sq-settings-row-detail">
            Add it to your browser, then turn that browser on here.
          </span>
        </div>
        <Button
          size="sm"
          aria-describedby={id}
          onClick={(e) => {
            // A double click opens the page once.
            if (e.detail <= 1) onGet();
          }}
          onKeyDown={(e) => {
            if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
          }}
        >
          Get the Extension
        </Button>
      </div>
    </div>
  );
}

function BrowserRow({
  browser,
  line,
  turning,
  still,
  onChange,
}: {
  browser: BrowserView;
  line: string;
  /** The state a change on its way asks for. */
  turning: boolean | undefined;
  /** Blocked: shown as it is, and cannot be changed. */
  still: boolean;
  onChange: (id: string, enabled: boolean) => void;
}): ReactElement {
  const id = useId();
  const pending = turning !== undefined;
  const name = browserName(browser.name);
  return (
    <li className="sq-settings-row sq-browser-row" aria-busy={pending || undefined}>
      <AppTile className="sq-agents-tile" icon={browser.icon}>
        {tileLetter(browser.name)}
      </AppTile>
      <div className="sq-settings-row-text">
        <bdi className="sq-settings-row-title sq-browser-name-text" title={name}>
          {name}
        </bdi>
        <span id={`${id}-line`} className="sq-settings-row-detail" aria-live="polite">
          {pending ? (
            turning ? (
              "Turning on…"
            ) : (
              "Turning off…"
            )
          ) : offNeverSeen(browser) ? (
            <>
              Off · the extension has never connected from <bdi>{name}</bdi>
            </>
          ) : (
            line
          )}
        </span>
      </div>
      <Switch
        checked={browser.enabled}
        disabled={still}
        busy={pending}
        once
        aria-label={`${name}, extension`}
        aria-describedby={`${id}-line`}
        onCheckedChange={(next) => onChange(browser.id, next)}
      />
    </li>
  );
}

/** The temporary place, where it bites (w6): the rail card's words, leading the page. */
function PlaceNote({
  title,
  text,
  onShow,
}: {
  title: string;
  text: string;
  onShow: (() => void) | undefined;
}): ReactElement {
  const id = useId();
  return (
    <div className="sq-agents-panel sq-browser-place">
      <Icon icon={Info} />
      <div className="sq-settings-row-text">
        <span id={`${id}-title`} className="sq-browser-place-title">
          {title}
        </span>
        <span id={`${id}-text`} className="sq-settings-row-detail">
          {text}
        </span>
      </div>
      {onShow ? (
        <Button
          size="sm"
          aria-describedby={`${id}-title ${id}-text`}
          onClick={(e) => {
            // A double click shows the app once: its second click is not another.
            if (e.detail <= 1) onShow();
          }}
          onKeyDown={(e) => {
            if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
          }}
        >
          Show in Finder
        </Button>
      ) : null}
    </div>
  );
}

/** No browser found (R13-3 A): one panel in place of the list, with the way forward. */
function NoBrowser({
  onLookAgain,
}: {
  onLookAgain: (() => Promise<void> | void) | undefined;
}): ReactElement {
  const id = useId();
  // Still, with its label, while its read is on its way (as a switch is while its change is).
  const reading = useRef(false);
  return (
    <section className="sq-agents-panel sq-agents-fault" role="status" aria-labelledby={id}>
      <span className="sq-agents-fault-icon" aria-hidden="true">
        <Icon icon={Globe} />
      </span>
      <h2 id={id} className="sq-agents-fault-title">
        No browser on this Mac can use the extension
      </h2>
      <p className="sq-agents-fault-text">
        Squurl’s extension works in Google Chrome, Microsoft Edge, Brave, Arc and Chromium. Install
        one of them, then choose Look Again.
      </p>
      <span className="sq-agents-fault-actions">
        <Button
          variant="ink"
          onClick={(e) => {
            // A double click reads once: its second click is not another.
            if (e.detail > 1 || reading.current) return;
            const read = onLookAgain?.();
            if (!read) return;
            reading.current = true;
            void read.finally(() => {
              reading.current = false;
            });
          }}
          onKeyDown={(e) => {
            if (e.repeat && (e.key === "Enter" || e.key === " ")) e.preventDefault();
          }}
        >
          Look Again
        </Button>
      </span>
    </section>
  );
}
