# Privacy facts

Every way Squurl, its helpers and its Chrome extension can reach a network, with the code that does it. The site's privacy page is written from this page. It lists what the code does, not what it means to do: code that opens a new way out changes this page in the same change.

`scripts/privacy-facts.test.ts` holds it to that. It fails when a name cited here is no longer in the file beside it, and when a file that can reach a network is not cited here.

Squurl has no account, no analytics and no telemetry. The library, its search index and the record of what agents did are files in the library's folder on this Mac, `~/Pictures/Squurl` (`LibraryChoice.defaultLibrary` in `native/Sources/SquurlShell/Library/LibraryLocation.swift`), or wherever the person keeps their library, such as another disk (`LibrarySeat.open` in `native/Sources/SquurlService/LibrarySeat.swift`).

## Requests Squurl makes

There are three.

### 1. The update check

- **What.** One GET of `https://squurl.com/appcast.xml`, the signed list of versions. When it names a newer Squurl, one GET of that version's file, from the address in the list. The file is checked against the update key before it is opened and is installed when Squurl quits.
- **What starts it.** Squurl itself, once a day, while Settings' automatic check is on. Also a person, with Check Now or Check for Updates…. With the automatic check off, nothing is asked or downloaded until the person does.
- **What is sent.** The request, with no query, and these headers: `Host`, `Accept`, `Accept-Language` (the languages set on this Mac), `Accept-Encoding`, `Connection` and `User-Agent`, which holds Squurl's version and `Sparkle/2.10.1`. No identifier, no description of the Mac. `just update-test` prints the request a Debug app sends to a server on the same Mac.
- **Who sees it.** The host of squurl.com, and for the file, GitHub, where `just release` puts it.
- **When it never happens.** In a build without an update key, which is every build but a release, in an app run from a disk image or a temporary folder, and in the automated checks.

Code: `SUFeedURL`, `SUScheduledCheckInterval`, `SUAutomaticallyUpdate`, `SURequireSignedFeed` and `SUVerifyUpdateBeforeExtraction` in `native/App/Info.plist`; `SparkleEngine.feedParameters` and `AppUpdates.offReason` in `native/Sources/SquurlShell/Updates/SparkleEngine.swift`; `AppUpdates.check` and `AppUpdates.setAutomatic` in `native/Sources/SquurlShell/Updates/AppUpdates.swift`; `RELEASES` in `scripts/release/release.ts`. The request itself is made by [Sparkle](https://sparkle-project.org) 2.10.1.

### 2. A picture or video saved by its address

- **What.** One GET of the address, and one for each redirect, at most five. Always https. The bytes are kept only when they are a picture or a video.
- **What starts it.** Save Image to Squurl or Save Video to Squurl in the Chrome extension, or the pictures chosen in its panel, or an agent app or a script that asks for the file at an address (`expect: "media"`). When Squurl is closed, the extension's save waits, and the download happens when Squurl opens.
- **What is sent.** `Host`, `User-Agent: Squurl`, `Accept`, `Accept-Encoding` and `Connection`. No cookies, no sign-in, no page it came from, no version.
- **Who sees it.** The site the address names, and any site it redirects to.
- **What never causes it.** Saving a link or a page, by any route: Squurl keeps the address and does not visit it until a person presses Get Picture (3). Pasting, dropping, watched folders and the iPhone's shortcut bring the file itself or an address to keep.
- **The guard.** An address on this Mac or its local network is refused, before connecting and again once connected.

Code: `Core.download` in `native/Sources/SquurlCore/Core.swift`; `MediaFetcher.download` and `Following.get` in `native/Sources/SquurlCore/Fetcher.swift`; `NetworkTransport.exchange` and `Target.request` in `native/Sources/SquurlCore/NetworkTransport.swift`; `AddressPolicy.refuses` in `native/Sources/SquurlCore/AddressPolicy.swift`; `imageInput` in `apps/extension/src/request.ts`; `UrlExpect` in `packages/api/src/items.ts`.

### 3. The picture of a saved link

- **What.** One GET of the link's address, read to the end of the page's head and no further, at most 1 MB; then one GET of the picture that the head names for sharing, at most 10 MB. One more for each redirect, at most five each. Always https. Nothing on the page runs, and nothing else it names is fetched.
- **What starts it.** A person, with Get Picture on a link or on a selection of links: one press, one visit to each. No setting makes it happen by itself, and no agent app, script or extension can ask for it.
- **What is sent.** `Host`, `User-Agent: Squurl`, `Accept`, `Accept-Encoding` and `Connection`. No cookies, no sign-in, no page it came from, no languages, no version, and nothing of an address after a `#`.
- **Who sees it.** The link's site, any site it redirects to, and the site that holds the picture.
- **How much at once.** Four visits, and one to a site. Each ends after 20 seconds, and Stop ends them all. A site that says it is asked too much is left alone for a minute.
- **The guard.** An address on this Mac or its local network is refused, before connecting and again once connected, also after a redirect and for the picture.

Code: `PictureHandlers.fetch` in `native/Sources/SquurlCore/Visits/PictureHandlers.swift`; `LinkVisitor.visit` and `VisitPlaces` in `native/Sources/SquurlCore/Visits/LinkVisitor.swift`; `PageReader` in `native/Sources/SquurlCore/Visits/PageReader.swift`; `Following.get` in `native/Sources/SquurlCore/Fetcher.swift`; `NetworkTransport.exchange` and `Target.request` in `native/Sources/SquurlCore/NetworkTransport.swift`; `AddressPolicy.refuses` in `native/Sources/SquurlCore/AddressPolicy.swift`; `VISIT_TIMEOUT_MS`, `VISITS_AT_ONCE`, `VISIT_PAGE_MAX_BYTES` and `VISIT_PICTURE_MAX_BYTES` in `packages/api/src/limits.ts`.

macOS looks up the names in all three requests and checks the certificates, as it does for every app.

## What Squurl hands to something else

Squurl makes no request here. It asks macOS, or another app, to act.

- **A link opens in the default browser** when a person opens it, and so does Squurl Help in the Help menu. Code: `ShellHost.webView` in `native/Sources/SquurlShell/Host/ShellHost.swift`; `NativeCommands.openExternal` and `SystemHostEffects.open` in `native/Sources/SquurlShell/Native/HostCommands.swift`; `MainMenu.helpAddress` in `native/Sources/SquurlShell/Window/MainMenu.swift`.
- **A file still in iCloud** is downloaded by macOS, at Squurl's request, when it appears in a folder the person told Squurl to watch. The iPhone's folder is one: its shortcut saves to the person's own iCloud Drive. This happens without a click. Code: `FolderWatcher.look` and `Configuration.download` in `native/Sources/SquurlCore/Inbox/FolderWatcher.swift`.
- **Sharing or opening an item in another app** gives that app the file or the address, when a person chooses it. Code: `NativeCommands.share` in `native/Sources/SquurlShell/Native/NativeCommands.swift`; `SystemHostEffects.openFile` in `native/Sources/SquurlShell/Native/FileCommands.swift`.
- **A collection saved as a file** goes where the person puts it, and nowhere else. It holds the collection's pictures, videos and PDFs with their titles, tags and sources, and its links and notes. Notes on items, details and descriptions are in it only when they are asked for, a description with who wrote it: the sender, without a name, or an app by its name; hidden items never. The place where a picture, or a video in an MP4 or QuickTime file, was taken is taken out of the copy unless it is asked for, and what still says it stays out; what else is written in the files goes along. An opened one is read on this Mac alone: no address in it is visited, and its files count as a stranger's. Code: `CollectionFileWriter` in `native/Sources/SquurlCore/CollectionFiles/CollectionFileWriter.swift`; `TakenPlace.look` and `TakenPlace.remove` in `native/Sources/SquurlIngest/TakenPlace.swift`; `CollectionFileReader` in `native/Sources/SquurlCore/CollectionFiles/CollectionFileReader.swift`.
- **An agent app** that is asked to describe pictures looks at them to do it: they go to the service it works with, as any picture it looks at does, on contact sheets of 50. Squurl itself sends nothing for it and has no model of its own for it. What the agent writes is kept in the library on this Mac. Code: `DescribeTool` in `native/Sources/SquurlMCP/DescribeTool.swift`.
- **An agent app** gets what it asks Squurl for, over a socket on this Mac, and may send it to its own service. It can ask only after the person turns on Allow agents and allows that app; the command line needs its own permission. Code: `Registry.agentAccess` in `native/Sources/SquurlIPC/Service/Registry.swift`; `SocketServer` in `native/Sources/SquurlIPC/SocketServer.swift`.
- **What is selected or open in the window** an agent app that may read is told when it asks, and each asking is in Activity. Nothing is sent to it by itself. Squurl keeps it in memory while the window is open and never writes it down; hidden items and the Trash are left out. Code: `WindowView` in `native/Sources/SquurlCore/ViewHandlers.swift`.

## What Squurl notices on this Mac

- **Which app is in front**, while Squurl watches a folder, so that a screenshot can carry the name of the app it shows. macOS tells every app this and asks for no permission. Squurl remembers the names of the last five minutes in memory. The one thing it writes down is one name, on the item of a screenshot that this Mac has just taken and that came into a watched folder; every other name is forgotten. It never names itself, the lock screen or the login window, and where it is not certain it writes no name. Code: `FrontAppMemory` in `native/Sources/SquurlCore/Inbox/FrontApps.swift`; `SystemFrontApps.start` in `native/Sources/SquurlShell/Service/SystemFrontApps.swift`.
- **Where that app's windows lie**, once, as a screenshot of one window comes in, or of one whole display of several: a window that lies behind must not get the name of the app before it. Their titles are not read, no other app's windows are looked at, and nothing of it is kept. How long nobody has touched this Mac is asked too, for a screenshot that iCloud brings from another Mac. Code: `SystemFrontApps.surroundings` and `SystemFrontApps.idle` in `native/Sources/SquurlShell/Service/SystemFrontApps.swift`.
- That name is part of the item, as the source of any other is: search finds it, a collection saved as a file holds it, and an agent app that may read sees it.

## What an agent learns of this Mac

An agent app that the person has allowed, and the command line, are told where the library is: the full path of its folder as they connect, and the full path of every picture they ask to look at. They need it to read the pictures. The path holds the name of the person's account on this Mac and, when the library is on another disk, that disk's name. This is so with Read alone.

- `squurl mcp`, which most agents use, keeps those paths to itself: it reads the pictures and gives the agent the pictures. An agent that runs commands on this Mac can ask in other ways.
- While the library is on a disk that is away, a program is told that it is away, and neither the disk's name nor a path.
- The commands that say where the library is or bring it elsewhere are the app's own; no agent and no command line can be given them.

Code: `Control.welcome` in `native/Sources/SquurlIPC/Control.swift`; `ImageReader.bytes` in `native/Sources/SquurlMCP/Images.swift`; `LibraryMissing.message` in `native/Sources/SquurlIPC/Service/ServiceTypes.swift`.

## What Activity shows of an agent

- Every change an agent or the command line makes, and its searches and looks at items, as counts: never the words searched or which items were read. Code: `RecordedReads` in `native/Sources/SquurlCore/Session.swift`.
- Not listed: reading the names of collections and tags, or the library's colors.
- Kept for 30 days. Code: `ACTIVITY_KEEP_DAYS` in `packages/api/src/limits-first.ts`.
- A change can be undone while it is listed, unless the same thing was changed again since or its item was deleted forever. Code: `Activity` in `packages/api/src/history.ts`.

## What the browser loads for the extension

- **What.** The pictures and videos of one page, from the addresses that page has for them, so that a person can choose among them in the extension's panel: a picture when it comes near the part of the wall that is seen, a video when it is seen or pointed at. Chrome makes the requests, not Squurl.
- **What starts it.** Choose Pictures… in the panel, on the page it is pressed over. It never happens by itself.
- **What is sent.** What Chrome sends for any picture, without its cookies and without the page it came from.
- **Who sees it.** The sites that hold those pictures, as a rule the ones the page had asked already.
- **What is read for it.** The addresses, sizes and descriptions of the page's pictures and videos and the makers it names for them (below), once, or again after the page was scrolled to its end and back when a person presses Scroll for More. No other text and no field. Only what a person saves goes to Squurl, which then downloads it as in 2.

Code: `picturesInPage` in `apps/extension/src/in-page-pictures.ts`; `lookForPictures` in `apps/extension/src/scripting.ts`; `picturesOf` in `apps/extension/src/page-pictures.ts`; `openWall` in `apps/extension/src/wall-panel.ts`.

## What makes no request

- **The interface** is files inside the app, loaded through a scheme of its own. Its policy allows scripts, pictures, video and requests only from those files and the library, and the app refuses to open any other page in its window. Only a development build can load the interface from a server, on this Mac. Code: `ContentSecurityPolicy.bundledInterface` in `native/Sources/SquurlShell/Schemes/AppSchemeHandler.swift`; `ShellHost.isInterfaceURL` in `native/Sources/SquurlShell/Host/ShellHost.swift`; `ShellConfiguration.devServer` in `native/Sources/SquurlShell/Host/ShellConfiguration.swift`.
- **An animated picture**, and a video’s file or the part of it that says when each frame begins, are read with `fetch`, from the library. Code: `DrawnReel.open` in `packages/app/src/shell/reel.ts`; `readFrameTimes` in `packages/app/src/shell/frameTimes.ts`.
- **A video** that names other files or addresses inside itself never has them followed when Squurl reads it. Code: `MediaProbe.isolatedAsset` in `native/Sources/SquurlIngest/MediaProbe.swift`.
- **The Chrome extension** sends what it has to Squurl on the same Mac and to nothing else, and has the browser load nothing but the pictures of Choose Pictures… (above). It asks for `activeTab`, `contextMenus`, `nativeMessaging` and `storage`, and for no site. It runs nothing in a page, except when a person presses Choose Pictures… (above) or Capture Whole Page, or saves a picture, a video or the page. Such a save reads who the page says made it: what the page states about itself for search engines, the names it marks as makers beside its pictures, and its author; one name of all that goes along, and only where it is said of what is saved. Capture Whole Page scrolls the page to its end and back, one picture for each window’s height, and hides what sticks to the window meanwhile; what runs for it reads no text, no field and no address and returns only numbers. For each it asks for one more permission, `scripting`, inside the press, and gives it back when the page is done, stopped or failed, or at the next start if the browser closed meanwhile. It reads a tab's address and title when a person uses its menu or opens its panel there. It takes a picture of what the tab shows on Capture Visible Page, of the whole page on Capture Whole Page, and when a person saves that page, from the panel or the menu, unless they turned the picture off in the panel (it is on at first); saving a link to another page takes none. After Chrome closes it keeps that one choice, on or off, and nothing else. Code: `PERMISSIONS`, `OPTIONAL_PERMISSIONS` and `checkProductionBuild` in `apps/extension/src/build-check.ts`; `onMenuClick` and `fromPanel` in `apps/extension/src/entrypoints/background.ts`; `pagePicture` in `apps/extension/src/page-picture.ts`; `inPage` in `apps/extension/src/in-page.ts`; `makersInPage` in `apps/extension/src/in-page-makers.ts` and `makersFrom` in `apps/extension/src/maker.ts`; `askForPage`, `giveBackPage` and `runInPage` in `apps/extension/src/scripting.ts`; `addsPicture` in `apps/extension/src/kept.ts`.
- **The command line and the MCP server** reach the app through a socket file on this Mac. Code: `SocketClient.connect` in `native/Sources/SquurlIPC/SocketClient.swift`.
- **Search, tags, colors and the words read from pictures** are worked out on this Mac, with SQLite and Apple's Vision and Natural Language frameworks. Code: `ItemAnalyzer` in `native/Sources/SquurlIntelligence/ItemAnalyzer.swift`.
