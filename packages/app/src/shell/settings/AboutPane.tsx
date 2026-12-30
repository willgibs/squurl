import {
  AboutPage,
  cleanUntrustedText,
  LicensesPage,
  type LicenseView,
  SITE_URL,
  WhatsNewPage,
} from "@squurl/ui";
import { type ReactElement, useEffect, useRef, useState } from "react";
import type { HostServices } from "../../host.ts";
import { openAddress } from "../address.ts";
import { allVersionsUrl, RELEASE_NOTES } from "../releaseNotes.ts";
import {
  aboutVersion,
  detailsText,
  LICENSES_REFUSED,
  licenseName,
  licensesCount,
  licenseText,
} from "../settingsWords.ts";
import type { SettingsFacts } from "./facts.ts";
import { type PaneProps, useKeptFocus, Waiting } from "./pane.tsx";

/** What is open in About's place: the list of what changed, or the open-source licenses. */
export type AboutList = "news" | "licenses";

export function AboutPane({
  host,
  open,
  heading,
  facts,
  list,
  onList,
  copyDetails,
  initialDetailsCopied,
}: PaneProps & {
  facts: SettingsFacts;
  list: AboutList | null;
  onList: (list: AboutList | null) => void;
  copyDetails: (text: string) => Promise<boolean>;
  initialDetailsCopied: boolean;
}): ReactElement {
  useKeptFocus({ open, heading });
  const licenses = useLicenses(host.licenses, list === "licenses");
  const newsRow = useRef<HTMLButtonElement>(null);
  const licensesRow = useRef<HTMLButtonElement>(null);
  // Into a list, focus starts at its title; back in About, at the row that opened it.
  const listed = useRef(list);
  useEffect(() => {
    const was = listed.current;
    if (was === list) return;
    listed.current = list;
    (list ? heading : was === "licenses" ? licensesRow : newsRow).current?.focus();
  }, [list, heading]);
  const back = () => onList(null);
  const waiting = <Waiting until={facts.info !== undefined} />;
  if (list === "news") {
    const url = allVersionsUrl(facts.info?.version);
    return (
      <>
        <WhatsNewPage
          headingRef={heading}
          notes={RELEASE_NOTES}
          onBack={back}
          allVersionsUrl={url}
          onOpenAllVersions={() => openAddress(url)}
        />
        {waiting}
      </>
    );
  }
  if (list === "licenses") {
    const read = licenses === "refused" ? null : licenses;
    return (
      <>
        <LicensesPage
          headingRef={heading}
          libraries={read}
          refused={licenses === "refused" ? LICENSES_REFUSED : undefined}
          countLine={licensesCount(read?.length ?? 0)}
          onBack={back}
        />
        {waiting}
      </>
    );
  }
  return (
    <>
      <AboutPage
        headingRef={heading}
        version={facts.info ? aboutVersion(facts.info.version, facts.info.build) : null}
        onOpenSite={() => openAddress(SITE_URL)}
        onWhatsNew={() => onList("news")}
        whatsNewRef={newsRow}
        onLicenses={host.licenses ? () => onList("licenses") : undefined}
        licensesRef={licensesRow}
        onCopyDetails={() =>
          copyDetails(
            detailsText({
              app: facts.info,
              macOS: host.macOS,
              library: facts.library,
              storage: facts.storage,
            }),
          )
        }
        initialCopied={initialDetailsCopied}
      />
      {waiting}
    </>
  );
}

/** Read through the host each time the list opens; nothing shows until it answers. */
function useLicenses(
  read: HostServices["licenses"],
  open: boolean,
): readonly LicenseView[] | "refused" | null {
  const [licenses, setLicenses] = useState<readonly LicenseView[] | "refused" | null>(null);
  useEffect(() => {
    if (!open || !read) return;
    let live = true;
    setLicenses(null);
    read().then(
      (list) =>
        live &&
        setLicenses(
          list.map((p) => ({
            name: cleanUntrustedText(p.name, 200),
            version: cleanUntrustedText(p.version, 32),
            license: licenseName(p.license),
            text: licenseText(p.text),
          })),
        ),
      () => live && setLicenses("refused"),
    );
    return () => {
      live = false;
    };
  }, [open, read]);
  return licenses;
}
