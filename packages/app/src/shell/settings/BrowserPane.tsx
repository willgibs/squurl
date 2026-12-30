import { BrowsersStore } from "@squurl/data";
import { BrowserPage, cleanUntrustedText, EXTENSION_URL } from "@squurl/ui";
import type { ReactElement } from "react";
import { openAddress } from "../address.ts";
import { PLACE_TEXT, PLACE_TITLE } from "../partWords.ts";
import { type PaneProps, useKeptFocus, usePageStore, Waiting } from "./pane.tsx";

/** Its store reads the list when the page opens, after each change and when the extension connects or goes. */
export function BrowserPane({
  client,
  host,
  open,
  heading,
  told,
  now,
  timeZone,
}: PaneProps): ReactElement {
  useKeptFocus({ open, heading });
  const { store, snap } = usePageStore(BrowsersStore, client);
  const revealApp = host.revealApp;
  return (
    <>
      <BrowserPage
        headingRef={heading}
        status={snap?.status ?? "loading"}
        browsers={(snap?.browsers ?? []).map((b) => ({ ...b, icon: host.appIcon?.(b.id) }))}
        changing={snap?.changing}
        blocked={snap?.blocked ? { title: PLACE_TITLE, text: PLACE_TEXT } : undefined}
        // As on the rail's card, a refused reveal says nothing.
        onShowApp={revealApp ? () => void revealApp().catch(() => {}) : undefined}
        onLookAgain={() => store?.refresh()}
        onGetExtension={() => openAddress(EXTENSION_URL)}
        onChange={(id, on) => {
          const b = snap?.browsers.find((x) => x.id === id);
          if (!b || !store) return;
          store
            .setBrowser(b.id, on)
            .catch(told.failed(`${on ? "turn on" : "turn off"} ${cleanUntrustedText(b.name)}`));
        }}
        notices={told.notices}
        onDismissNotice={told.dismiss}
        {...(now === undefined ? {} : { now })}
        timeZone={timeZone}
      />
      <Waiting until={!!snap && snap.status !== "loading"} />
    </>
  );
}
