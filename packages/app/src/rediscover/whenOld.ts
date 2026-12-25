import { holdsOld, type LibraryStore, type SearchClock } from "@squurl/data";

/** After a change it waits this long for the next one: a folder that comes in is many. */
const QUIET_MS = 1000;

/**
 * Says whether the library holds enough that is old for Rediscover: once now, and while it does not
 * again as things are added and as the window is come back to, since days pass and an old library
 * can be brought in. Null when the core could not say. Returns what ends it.
 */
export function whenOld(
  store: LibraryStore,
  now: () => SearchClock,
  told: (some: boolean | null) => void,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let over = false;
  const end = () => {
    over = true;
    clearTimeout(timer);
    off();
    window.removeEventListener("focus", ask);
  };
  const ask = () => {
    void holdsOld(store.client, now()).then(
      (some) => {
        if (over) return;
        if (some) end();
        told(some);
      },
      () => !over && told(null),
    );
  };
  const off = store.onItemsChanged(() => {
    clearTimeout(timer);
    timer = setTimeout(ask, QUIET_MS);
  });
  window.addEventListener("focus", ask);
  ask();
  return end;
}
