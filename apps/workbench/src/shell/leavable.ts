import { type Leaving, watchChanges } from "@squurl/app";
import type { CoreClient } from "@squurl/core-client";

declare global {
  interface Window {
    /** Test hook: what the Mac app calls before the library closes (`window.squurlLeave` there). */
    __leave?: Leaving["leave"];
  }
}

/** The client for a story's window, which can be asked to leave as the Mac app's is. */
export function leavable(of: CoreClient): CoreClient {
  const { client, leave } = watchChanges(of);
  window.__leave = leave;
  return client;
}
