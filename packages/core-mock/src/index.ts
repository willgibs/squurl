import {
  type ClientOptions,
  type CoreClient,
  createCoreClient,
  inProcessTransport,
} from "@squurl/core-client";
import { type MockClientSpec, MockLibrary, type MockOptions } from "./library.ts";

export type { GivenItem, GivenLibrary } from "./fixtures.ts";
export {
  MOCK_HOME,
  MOCK_PHONE_FOLDER,
  MOCK_WATCH_PLACES,
  MOCK_WATCHED_FOLDERS,
  MockFolders,
  type WatchedFolderFixture,
} from "./folders.ts";
export type { GivenBoard } from "./given-boards.ts";
export {
  EXTENSION_COMMANDS,
  type MockClient,
  type MockClientSpec,
  type MockConnection,
  MockLibrary,
  type MockOptions,
} from "./library.ts";
export { MOCK_GIVEN, type MockFile, MockMoves } from "./moves.ts";
export { OPENED_COMMANDS, openedLibrary } from "./opened.ts";
export type { MockPdf } from "./pdf.ts";
export { type LatePictures, MockPictures } from "./pictures.ts";
export { MOCK_DISKS, type MockDisk, MockPlace } from "./place.ts";
export {
  MOCK_APP_INFO,
  MOCK_BROWSERS,
  MOCK_BROWSERS_EACH_STATE,
  MOCK_LIBRARY_STORAGE,
  MOCK_LONG_LIBRARY_PATH,
} from "./service.ts";

export interface MockCoreOptions extends MockOptions, ClientOptions {
  /** Who the client is. Default: the app, with every scope. */
  client?: MockClientSpec;
}

/**
 * An in-memory core with seeded fixtures behind a `CoreClient`, for development, tests and the
 * site demo. For several clients on one library, use `new MockLibrary()` and `connect()`.
 */
export function createMockCore(
  options: MockCoreOptions = {},
): CoreClient & { library: MockLibrary } {
  const library = new MockLibrary(options);
  const client = createCoreClient(inProcessTransport(library.connect(options.client)), options);
  return Object.assign(client, { library });
}
