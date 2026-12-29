// A kept search's mark: one picture from what it finds (`SearchPictures`), round where a collection's
// is a rounded square. One that finds none shows the magnifier, and until that is known the place is
// held. Like a collection's it asks for its picture only while it is in sight.
import type { SearchID } from "@squurl/api/types";
import { Icon, PictureMark } from "@squurl/ui";
import { Search } from "lucide-react";
import {
  type ReactElement,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import {
  CollectionPicturesContext,
  hex,
  nothing,
  watchSight,
} from "../collections/CollectionPicture.tsx";
import { roomOn } from "../grid/tile.ts";

export function SearchMark({ id, className }: { id: SearchID; className?: string }): ReactElement {
  const { searches, mediaOf } = useContext(CollectionPicturesContext);
  const read = useCallback(() => searches?.get(id), [searches, id]);
  const known = useSyncExternalStore(searches?.subscribe ?? nothing, read, read);
  const el = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!searches || !el.current) return;
    let release: (() => void) | null = null;
    const stop = watchSight(el.current, (inSight) => {
      release?.();
      release = inSight ? searches.want(id) : null;
    });
    return () => {
      stop();
      release?.();
    };
  }, [searches, id]);
  const picture = typeof known === "object" ? known : undefined;
  const color = picture?.color ?? picture?.palette?.[0]?.color;
  return (
    <PictureMark
      ref={el}
      className={className ? `sq-search-mark ${className}` : "sq-search-mark"}
      src={picture ? mediaOf(picture, "mark") : undefined}
      color={color === undefined ? undefined : hex(color)}
      pictureStyle={roomOn(color)}
      icon={known === "none" ? <Icon icon={Search} size={16} /> : undefined}
    />
  );
}
