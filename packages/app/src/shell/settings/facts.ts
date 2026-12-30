import type { AppInfoResult, LibraryInfoResult, LibraryStorageResult } from "@squurl/api/types";
import type { CoreClient } from "@squurl/core-client";
import { useEffect, useState } from "react";
import { storageAgainMs } from "../librarySize.ts";

/** What a fact is: undefined while it is asked for, null when the app could not say. */
type Fact<T> = T | null | undefined;

export interface SettingsFacts {
  info: Fact<AppInfoResult>;
  storage: Fact<LibraryStorageResult>;
  library: Fact<LibraryInfoResult>;
}

/**
 * What General and About show from the app (`app.info`, `library.storage`): asked when Settings
 * opens; the storage again each time General opens, until its size is the newest (`storageAgainMs`).
 */
export function useSettingsFacts(
  client: CoreClient,
  active: boolean,
  general: boolean,
  about: boolean,
): SettingsFacts {
  const [info, setInfo] = useState<Fact<AppInfoResult>>(undefined);
  const [library, setLibrary] = useState<Fact<LibraryInfoResult>>(undefined);
  const [storage, setStorage] = useState<Fact<LibraryStorageResult>>(undefined);
  useEffect(() => {
    if (!active) return;
    let live = true;
    client.call("app.info").then(
      (r) => live && setInfo(r),
      () => live && setInfo((was) => was ?? null),
    );
    return () => {
      live = false;
    };
  }, [client, active]);
  // How the backups are doing, for General; and About's Copy details reads the library's counts. Once
  // when either opens (never on a timer).
  useEffect(() => {
    if (!active || !(general || about)) return;
    let live = true;
    client.call("library.info").then(
      (r) => live && setLibrary(r),
      () => live && setLibrary((was) => was ?? null),
    );
    return () => {
      live = false;
    };
  }, [client, active, general, about]);
  useEffect(() => {
    if (!active || !(general || about)) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let asked = 0;
    // Only General asks again; About asks once.
    const again = (known: boolean) => {
      const ms = general ? storageAgainMs(asked, known) : null;
      if (ms !== null) timer = setTimeout(ask, ms);
    };
    const ask = () => {
      asked += 1;
      return client.call("library.storage").then(
        (r) => {
          if (!live) return;
          setStorage(r);
          again(r.bytes !== undefined);
        },
        () => {
          if (!live) return;
          setStorage((was) => was ?? null);
          again(false);
        },
      );
    };
    void ask();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, active, general, about]);
  return { info, storage, library };
}
