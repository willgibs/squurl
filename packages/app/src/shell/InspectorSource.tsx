// Where the item came from, under its title. A link gives its own address, an arrow
// after it, and the page it was found on when that differs; anything else gives its page.
import type { Item } from "@squurl/api/types";
import { Icon, onlyFirstPress, Tooltip } from "@squurl/ui";
import { ArrowUpRight } from "lucide-react";
import {
  type ComponentProps,
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type RefObject,
  useMemo,
  useRef,
} from "react";
import {
  addressParts,
  hostOpensAddresses,
  httpAddress,
  linkAddress,
  openAddress,
  siteOf,
} from "./address.ts";
import { foundOnPage } from "./foundOnPage.ts";
import { cleanName } from "./labels.ts";
import { sourceWords } from "./source.ts";

/**
 * The longest address a tooltip shows whole, about eleven lines at its width (HttpUrl allows 4096;
 * the end is cut, the start with the site always shows).
 */
const TIP_MAX = 512;

/**
 * A control that sends a command acts once per press: not for the second click of a double
 * click, not for a held Return, and not again while the last one is on its way.
 */
export function useOnce(action: () => unknown, when: () => boolean = () => true) {
  const busy = useRef(false);
  return {
    onClick(e: MouseEvent) {
      // Asked at the click, not at render: the shell connects its host after the first render.
      if (!when()) return;
      e.preventDefault();
      if (e.detail > 1 || busy.current) return;
      busy.current = true;
      void Promise.resolve(action()).finally(() => {
        busy.current = false;
      });
    },
    onKeyDown(e: KeyboardEvent) {
      if (when()) onlyFirstPress(e);
    },
  };
}

/**
 * An address as a link that opens it (through the host where it opens addresses), with `tip` on
 * hover and focus; plain text if not http(s). Left to right, with the site and each segment
 * isolated: no right-to-left letters in the path can reorder the site or move ahead of it.
 */
export function AddressLink(p: {
  url: string;
  tip: string;
  parts: string[];
  anchor?: ComponentProps<typeof Tooltip>["anchor"];
  /** The whole address (320 px wide), or a page's title or site. */
  wide?: boolean;
  /** The tooltip opens above it, where what is under it must stay clear. */
  above?: boolean;
  /** Set over several lines, it is still read as one address. */
  whole?: boolean;
  className?: string;
}): ReactElement {
  const href = httpAddress(p.url);
  const once = useOnce(() => openAddress(href), hostOpensAddresses);
  const text = p.parts.map((part, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one address, in order.
    <Fragment key={i}>
      {i > 0 ? (
        <>
          /<wbr />
        </>
      ) : null}
      <bdi>{part}</bdi>
    </Fragment>
  ));
  if (!href)
    return (
      <span className={p.className} dir="ltr">
        {text}
      </span>
    );
  return (
    <Tooltip
      content={
        <span className={p.wide ? "sq-shell-address-tip" : "sq-shell-site-tip"} dir="ltr">
          {p.tip}
        </span>
      }
      anchor={p.anchor}
      side={p.above ? "top" : "bottom"}
    >
      <a
        className={`${p.className ?? "sq-shell-link"} sq-reach`}
        dir="ltr"
        href={href}
        target="_blank"
        rel="noreferrer"
        aria-label={p.whole ? p.parts.join("/") : undefined}
        {...once}
      >
        {text}
      </a>
    </Tooltip>
  );
}

/**
 * Places a tooltip below the whole source, 14 px under it: the tooltip's own offset is
 * 8 px, so the anchor reaches 6 px past the last line.
 */
function belowAll(lines: RefObject<HTMLElement | null>) {
  return {
    getBoundingClientRect: () => {
      const r = lines.current?.getBoundingClientRect() ?? new DOMRect();
      return new DOMRect(r.x, r.y, r.width, r.height + 6);
    },
  };
}

export function InspectorSource({
  item,
  addressOnStage,
}: {
  item: Item;
  /** The link has no picture: its address is what the stage shows, and is not said again here. */
  addressOnStage: boolean;
}): ReactElement | null {
  const lines = useRef<HTMLDivElement>(null);
  const below = useMemo(() => belowAll(lines), []);
  const link = linkAddress(item);
  const page = foundOnPage(item);
  if (link) {
    if (addressOnStage && !page) return null;
    return (
      <div className="sq-inspector-source" ref={lines}>
        {addressOnStage ? null : (
          <p>
            <AddressLink
              url={link}
              tip={cleanName(link, TIP_MAX)}
              parts={addressParts(link)}
              anchor={below}
              wide
            />
            {httpAddress(link) ? <Icon icon={ArrowUpRight} size={14} /> : null}
          </p>
        )}
        {page ? (
          <p>
            Found on{" "}
            <AddressLink
              url={page}
              tip={cleanName(item.sourceTitle) || cleanName(page, TIP_MAX)}
              parts={[siteOf(page)]}
              anchor={below}
            />
          </p>
        ) : null}
      </div>
    );
  }
  const words = sourceWords(item);
  if (!words) return null;
  return (
    <div className="sq-inspector-source">
      <p>
        {/* Only an http(s) address is a link: anything else is shown as cleaned text. */}
        {item.sourceUrl && httpAddress(item.sourceUrl) ? (
          <a
            className="sq-shell-link sq-reach"
            href={item.sourceUrl}
            target="_blank"
            rel="noreferrer"
          >
            {words}
          </a>
        ) : (
          <bdi>{words}</bdi>
        )}
      </p>
    </div>
  );
}
