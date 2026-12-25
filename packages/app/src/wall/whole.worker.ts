import { drawWhole, type WholeAsk } from "./whole.ts";

/** How far it is, or what came of it; neither for one that failed. */
export interface FromWhole {
  done?: number;
  picture?: Blob;
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<WholeAsk>) => void) | null;
  postMessage(message: FromWhole): void;
};

scope.onmessage = async ({ data }) => {
  try {
    scope.postMessage({ picture: await drawWhole(data, (done) => scope.postMessage({ done })) });
  } catch {
    scope.postMessage({});
  }
};
