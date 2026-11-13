import type { CoreClient } from "@squurl/core-client";

/** In-browser stand-in for the core. The real implementation lands with the api lane. */
export function createMockCore(): CoreClient {
  return {
    async call(command) {
      throw new Error(`core-mock: "${command}" is not implemented yet`);
    },
  };
}
