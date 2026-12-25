# Compatibility

What Squurl 1.0 writes, every later version reads. Squurl updates often and you update when you choose, so each part that outlives one version (your library, the messages between the app and its helpers, the browser extension, your preferences) promises what happens across versions. Every promise below names the test that holds it; a promise without a test is not made here.

## Your library

- A library is a folder with a manifest, `library.json`, whose `formatVersion` is 1 today. (`native/Tests/SquurlStoreTests/LibraryTests.swift` › `refusesANewerFormatInTheManifestOrTheDatabase`)
- A library written by an earlier Squurl opens in a later one: the later one runs the migrations the library lacks, and every item, collection, tag and activity row keeps its id. Migrations only go forward. (`native/Tests/SquurlStoreTests/FixtureLibraryTests.swift` › `aLibraryAnEarlierBuildWroteOpensWhole`)
- Before a migration changes anything, a copy of the database is kept in the library's `snapshots` folder. (same test)
- When a migration fails, those before it are taken back too: the database is as it was, and the Squurl from before the update still opens it. (`native/Tests/SquurlStoreTests/LibraryNotMadeTests.swift` › `aFailedMigrationTakesThoseBeforeItBack`)
- A library that opens keeps opening. A value that a fault of the disk made unreadable is read as what it should be, or left out, and the database as it was stays among the copies. A library with no such value is never rewritten for it. (`native/Tests/SquurlStoreTests/EveryColumnMendedTests.swift` › `eachColumnOfEachTable`, `aWholeLibraryOfAnyVersionIsLeftAsItIs`, `idsOfAnotherFormAreLeftAsTheyAre`)
- A library written by a newer Squurl is refused with one sentence, "This library was last opened by a newer version of Squurl. Update Squurl to open it. Nothing in it was changed.", and nothing in it changes: no file is removed or rewritten, and the only files that may be added are an empty lock file, `squurl.lock`, and SQLite's shared-memory index, `squurl.db-shm`, when either was missing, which every reader of a database updates. That holds whether the newer version raised `formatVersion` or only added a migration. (`native/Tests/SquurlShellTests/NewerLibraryTests.swift` › `aNewerManifestIsRefusedAndNothingChanges`, `aNewerDatabaseIsRefusedAndNothingChanges`, `aRefusedOpenAddsOnlyAnEmptyLockAndTheSharedMemoryIndex`)
- Libraries written by released versions are kept in this repository and opened by every build. Every release that adds a migration adds its own, and none is ever removed. (`native/Tests/Fixtures/libraries/`, `FixtureLibraryTests`)

## A collection saved as one file

- A file that holds a collection, "Smart ring.squurl", can be sent to someone whose Squurl is older than the one that made it. One in a newer format than this Squurl reads is not opened: it says "“Smart ring” was made by a newer Squurl" and offers to look for one, keeps nothing of it, and leaves it where it is. One that is opened is looked around in first, in a library of its own that goes with its page, and nothing is added until the person says so. (`packages/api/conformance/scenarios/117-collection-file.yaml`, `150-collection-file-opened.yaml`, on both cores; `apps/workbench/tests/interaction/opened-file.spec.ts`; `native/Tests/SquurlCoreTests/FolderWatcherTests.swift` › `aCollectionSavedAsAFileStaysWhereItIsAndIsNotAskedAboutAgain`)
- Files that released versions wrote are kept in this repository, and every build opens them and finds in them what was there. A release that writes them another way adds its own, and none is ever removed. (`native/Tests/Fixtures/collection-files/`, `native/Tests/SquurlCoreTests/CollectionFiles/KeptCollectionFileTests.swift` › `whatAReleaseWroteIsOpenedAsItWas`)
- Two things tell such a file, and every version writes both, since 1.0 looks for nothing else: (`InboxImporterTests.swift` › `aCollectionSavedAsAFileIsRefusedByPath`; `native/Tests/SquurlIngestTests/GivenFileTests.swift` › `aCollectionSavedAsAFileIsKnown`)
  - Its name ends in `.squurl`, in capitals or not. Its type is `com.squurl.collection`.
  - It is a ZIP whose first entry is named `squurl.json`. So its first 41 bytes hold `50 4B 03 04` at 0, the name's length `0B 00` at 26, and `squurl.json` at 30. The rest of the 41 may be anything, and nothing after them is read. They tell a file whose ending was lost on the way.

## The Core API

- The Core API has a semantic version, `API_VERSION`. (`packages/api/src/contract.test.ts` › `every command declares scope, mutation and MCP exposure, in a known namespace`)
- From 1.0.0, within 1.x, nothing in the Core API is removed or changed in meaning; a later version only adds. Nothing is removed or renamed: no command, event, parameter, result field, enum value, error code or error reason (`details.reason`). No command changes the scope it needs. No parameter becomes required and no new parameter is required. What a parameter accepts never narrows. A result field that was always present stays always present. A list of fixed positions in an answer, such as a layout row, never grows: what is new goes beside it. A change that adds raises the minor; a change of words only raises the patch. A client ignores a result field it does not know, and treats an enum value or an error code it does not know as it treats an unknown one today. Error reasons are the one exception on this page: review holds them, not a test. (`packages/api/src/frozen.test.ts` › `the generated schema keeps every promise of 1.0.0`)
- The same holds for the MCP helper's tools and the command line: no tool is removed, its input follows the rule for parameters and its output the rule for results; no command or flag is removed or changes meaning, and each error code keeps its exit code. (`native/Tests/SquurlMCPTests/FrozenToolsTests.swift` › `theToolsKeepEveryPromiseOf1_0_0`; `native/Tests/SquurlLinkTests/FrozenCommandLineTests.swift` › `theCommandLineKeepsEveryPromiseOf1_0_0`)
- A command the app does not have is answered `UNKNOWN_COMMAND`, never guessed at, so a newer tool talking to an older app learns what is missing. (`native/Tests/SquurlCoreTests/SquurlCoreTests.swift` › `unknownCommandsAndUnreadableRequests`; `packages/api/conformance/scenarios/14-errors-and-scopes.yaml`)

## The socket

- The socket that agents and the command line use has a protocol version, 1. A client that speaks another is refused with `protocol_unsupported` and the versions the app supports. (`native/Tests/SquurlIPCTests/ServerTests.swift` › `anotherProtocolVersionIsRefused`)

## The helpers inside the app

- The command line, the MCP helper and the browser's native host ship inside the app and update with it. The Core API version a helper names when it connects is information only: a helper that names another is served. (`native/Tests/SquurlShellTests/HelperVersionTests.swift` › `aHelperNamingAnotherAPIVersionIsServed`)
- `squurl --version` prints the app's version and the Core API's. (`native/Tests/SquurlLinkTests/CLIEndsTests.swift` › `versionIsTheDocumentedForm`)

## The Inbox

- Each entry in the Inbox folder names its format, `spool: 1`. An entry written in a newer format is left where it is, for a Squurl that can read it. (`native/Tests/SquurlCoreTests/InboxImporterTests.swift` › `anEntryInANewerFormatIsLeftWhereItIs`)

## Connected apps

- The list of connected apps, `clients.json`, has a version, 1. A list written by a newer Squurl is left as it is: no app is trusted and nothing in the list changes until a Squurl that can read it opens. (`native/Tests/SquurlIPCTests/Service/RegistryTests.swift` › `corruptRegistriesFailClosedAndAreKept`)

## Your preferences

- A preference this version does not know, written by a newer one, is kept through every change. (`native/Tests/SquurlShellTests/PreferenceTests.swift` › `aKeyThisBuildDoesNotKnowIsKept`)
- A preference whose value is missing, not readable or of another shape shows its default. (`packages/app/src/preferences.test.ts` › `a stored value` › `%s counts as absent: the fallback shows`)
- A preferences file that cannot be read (damaged, too large, or holding more than this version accepts) is never destroyed: before a new one is written, it is moved aside as `preferences.json.unreadable`. One is kept; a later one replaces an older one. (`PreferenceTests.swift` › `damageReadsAsEmptyAndTheNextWriteMovesItAside`, `anUnreadableFileReadsAsEmptyAndTheNextWriteMovesItAside`, `anOlderFileAsideIsReplaced`, `aMissingOrGoodFileIsNotMoved`)

## The browser extension

The extension updates through the browser's store, the app by its own updates, so each tells the other its version (`docs/protocols/native-host.md`, "Versions").

- The extension sends its version with every message, and the app answers with its own. (`native/Tests/SquurlNativeHostTests/VersionTests.swift` › `theStatusReplyCarriesTheAppsVersion`; `apps/extension/src/extension.test.ts` › `every message carries the extension's version; a request stays a valid envelope`)
- An app older than the field is read as an unknown version, never as an error, and an extension older than the field is served as before. (`extension.test.ts` › `the app's version is learned from status; a reply without it is an unknown version`; `VersionTests.swift` › `aTooOldExtensionIsToldToUpdate`, `whatIsNotAVersionIsServed`)
- When the app lacks what the extension asks for, the extension says "Update Squurl to use this." When the app serves only newer extensions, it says "Update the Squurl extension to keep saving." 1.0 serves every extension. (`extension.test.ts` › `an app without the command, and an app too new for this extension, each say what to do`; `VersionTests.swift` › `aTooOldExtensionIsToldToUpdate`, `noExtensionIsRefusedAtTheFirstFloor`)
- An answer to a save with an outcome the extension does not know can only come from a newer app, so the extension says "Update the Squurl extension to keep saving." (`extension.test.ts` › `an app without the command, and an app too new for this extension, each say what to do`)

## What a reading was made with

- Each reader names its method, and every stored reading keeps the name of the method that made it. A version that reads better will name a new method. (`native/Tests/SquurlShellTests/ReaderMethodTests.swift` › `theThreeReadersNameTheirMethods`; `native/Tests/SquurlCoreTests/AnalysisVisionTests.swift` › `aGeneratedPictureIsReadFoundAndItsPaletteKept`)
