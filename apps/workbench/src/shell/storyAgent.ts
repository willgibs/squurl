// A story's agent client that connects at its first call, not when the story opens: a connected
// agent puts a dot on the toolbar's agents button (round 12), and the stories that only keep an agent at
// hand for their tests were drawn with nobody connected.
import { type CoreClient, createCoreClient, inProcessTransport } from "@squurl/core-client";
import type { MockLibrary } from "@squurl/core-mock";

export function storyAgent(library: MockLibrary, name = "Story agent"): CoreClient {
  let agent: CoreClient | undefined;
  const connected = () => {
    agent ??= createCoreClient(inProcessTransport(library.connect({ kind: "agent", name })));
    return agent;
  };
  return {
    call: ((command: string, ...args: unknown[]) =>
      (connected().call as (c: string, ...a: unknown[]) => Promise<unknown>)(
        command,
        ...args,
      )) as CoreClient["call"],
    subscribe: (handler) => connected().subscribe(handler),
  };
}
