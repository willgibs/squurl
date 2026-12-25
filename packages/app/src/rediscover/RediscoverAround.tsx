// What stands around an old save on the stage: the line under it, which stays, and the buttons at
// the top right, which leave with the stage's own when nobody moves (rediscover.css).
import { isPage } from "@squurl/api/page-card";
import type { Item, ItemID } from "@squurl/api/types";
import { hasPicture, type RediscoverSave, tileOf } from "@squurl/data";
import { Button } from "@squurl/ui";
import { type ReactElement, useLayoutEffect, useRef, useState } from "react";
import { onResize } from "../resize.ts";
import { linkAddress } from "../shell/address.ts";
import { KIND_WORD } from "../shell/details.ts";
import { AddressLink } from "../shell/InspectorSource.tsx";
import { cleanName, itemName } from "../shell/labels.ts";
import type { MediaOf } from "../shell/media.ts";
import { sourceWords } from "../shell/source.ts";
import { fitLine } from "./line.ts";
import type { RediscoverPlace } from "./useRediscover.ts";

export interface RediscoverAroundProps {
  place: RediscoverPlace;
  mediaOf: MediaOf;
  /** The save stands as a page: its name, its address or its words are on the stage already. */
  paged: boolean;
  onMoreLike(id: ItemID): void;
}

/** Whose page a saved page is, and the way to it. Its picture says neither. */
function Site({ item }: { item: Item }): ReactElement | null {
  const link = isPage(item) ? linkAddress(item) : undefined;
  const site = link && sourceWords(item);
  if (!link || !site) return null;
  return (
    <span className="sq-rediscover-site">
      <AddressLink
        url={link}
        tip={cleanName(link, 512)}
        parts={[site]}
        className="sq-shell-link sq-reach"
        wide
        above
      />
      <span className="sq-rediscover-dot"> · </span>
    </span>
  );
}

/** Why it is here, in the room beside the small picture (line.ts), after whose page it is. */
function Why({ save, site }: { save: RediscoverSave; site: ReactElement | null }): ReactElement {
  const { line, named } = save;
  const why = useRef<HTMLParagraphElement>(null);
  const [fitted, setFitted] = useState(line);
  useLayoutEffect(() => {
    const el = why.current;
    const said = el?.parentElement;
    const row = said?.parentElement;
    const pen = document.createElement("canvas").getContext("2d");
    if (!el || !said || !row || !named || !pen) {
      setFitted(line);
      return;
    }
    const fit = () => {
      pen.font = getComputedStyle(el).font;
      const small = row.querySelector<HTMLElement>(".sq-rediscover-from");
      const beside = small ? small.offsetWidth + Number.parseFloat(getComputedStyle(row).gap) : 0;
      const most = Number.parseFloat(getComputedStyle(said).maxWidth);
      const all = Math.min(most, row.clientWidth - beside) - 2;
      // The site has half of the line at most, and is cut past that (rediscover.css).
      const site = el.querySelector(".sq-rediscover-site")?.textContent ?? "";
      const room = all - Math.min(pen.measureText(site).width, all / 2);
      setFitted(fitLine(named, room, (text) => pen.measureText(text).width));
    };
    return onResize([row], fit);
  }, [line, named]);
  return (
    <p ref={why} className="sq-rediscover-why">
      {site}
      <span>{fitted}</span>
    </p>
  );
}

export function RediscoverAround(p: RediscoverAroundProps): ReactElement | null {
  const { place, mediaOf } = p;
  // The last one's words stay while the next one is looked for, and fade with their picture when the
  // place is left half way. Onto the end they are gone at once: it has words where these stood.
  const kept = useRef<RediscoverSave | null>(null);
  const save = place.snap?.current ?? (place.snap?.end ? null : kept.current);
  kept.current = save;
  if (!save) return null;

  // One that was deleted while it stood here keeps its picture and loses its words.
  const { item, from } = save;
  // A page says its own name: the line then says what it is.
  const name = item && (p.paged ? KIND_WORD[item.kind] : cleanName(itemName(item)));
  const picture = from && mediaOf(from, "card");
  return (
    <>
      <div className="sq-rediscover-line">
        {picture ? (
          <img
            key={from.id}
            className="sq-rediscover-from"
            src={picture}
            alt=""
            draggable={false}
            style={{ backgroundColor: tileOf(from?.color) }}
          />
        ) : null}
        <div key={save.id} className="sq-rediscover-said">
          {name ? <p className="sq-rediscover-name">{name}</p> : null}
          <Why save={save} site={item && !p.paged ? <Site item={item} /> : null} />
        </div>
      </div>
      <div className="sq-rediscover-corner">
        {item && hasPicture(item) ? (
          <Button variant="glass" onClick={() => p.onMoreLike(item.id)}>
            More Like This
          </Button>
        ) : null}
        <Button variant="glass" onClick={place.leave}>
          Done
        </Button>
      </div>
      {/* What is on its way as the stage goes on (travel.ts); React draws nothing in it. */}
      <div className="sq-rediscover-travel" aria-hidden="true" />
    </>
  );
}
