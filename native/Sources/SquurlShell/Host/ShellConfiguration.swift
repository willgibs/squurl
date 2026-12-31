import Foundation
import SquurlCore

/// Everything the app decides about the shell; the host owns no policy of its own.
public struct ShellConfiguration: Sendable {
    /// The Vite dev server `SQUURL_UI_DEV=1` loads in Debug builds.
    public static let devServerURL = URL(string: "http://localhost:5173/")!

    /// Folder holding the bundled interface (`Contents/Resources/ui`).
    public var interfaceRoot: URL
    /// When set, the window loads this instead of the bundled interface.
    public var devServerURL: URL?
    public var mediaResolver: any MediaResolver
    /// The core. Gets every request whose command is not under `shell.`
    /// (`CoreConnection.commandHandler`).
    public var commandHandler: BridgeCommandHandler
    /// Draws a board for the person who wants its picture out of the app; nil without a library.
    public var boardPicture: BoardPictureMaker?
    /// The same for a PDF of one.
    public var boardPDF: BoardPDFMaker?
    /// And for a movie.
    public var boardMovie: BoardMovieMaker?
    /// Takes things out of a picture for the person; nil without a library.
    public var lifted: LiftedMaker?
    /// Opens a session of its own for Squurl from any app (`AnyAppController`); nil without a library,
    /// and then there is no such feature.
    public var panelSession: (@Sendable () async throws -> Session)?
    /// Told once the window has been closed for a while (`ShellHost.closedForLong`): what is kept for
    /// whoever looks at a list can go.
    public var windowStaysClosed: (@Sendable () async -> Void)?
    /// The page shows the bundled sample library instead of a real one (`--sample-library`).
    /// Reported to the page in `shell.info`.
    public var sampleLibrary = false
    public var isDebugBuild: Bool
    /// Vibrancy behind a transparent page. Off by default; the look is Will's call.
    public var vibrancy = false
    /// Logs native frame pacing once a second.
    public var frameProbe = false
    /// A throwaway website data store, for the smoke check and tests.
    public var ephemeralDataStore = false
    public var windowTitle = "Squurl"
    /// Where the window's frame and zoomed state are kept (`WindowPlacement.file(in:)`); nil
    /// keeps none and opens at the default.
    public var windowPlacementFile: URL?
    /// Where the interface's preferences are kept: `preferences.json` beside the window's file,
    /// so in the same support folder (`PreferenceFile`). Nil without a window file: the page then
    /// keeps its choices for the run only.
    public var preferencesFile: URL? {
        windowPlacementFile.map { PreferenceFile.file(in: $0.deletingLastPathComponent()) }
    }
    /// Where the appearance `shell.setAppearance` last accepted is kept for the next launch:
    /// `appearance.json` beside the window's file (`AppearanceMemory`). Nil without a window file:
    /// nothing is kept and the window opens in the system's appearance.
    var appearanceFile: URL? {
        windowPlacementFile.map { AppearanceMemory.file(in: $0.deletingLastPathComponent()) }
    }
    /// Where the text size `shell.setTextSize` last accepted is kept for the next launch:
    /// `text-size.json` beside the window's file (`TextSizeMemory`). Nil without a window file.
    var textSizeFile: URL? {
        windowPlacementFile.map { TextSizeMemory.file(in: $0.deletingLastPathComponent()) }
    }
    /// Where the shortcut for Squurl from any app is kept (`AnyAppShortcut`). Nil without a window
    /// file: the choice lasts for the run.
    var anyAppFile: URL? {
        windowPlacementFile.map { AnyAppShortcut.file(in: $0.deletingLastPathComponent()) }
    }
    /// Keeps the display on while a board is presented; nil, as in every test and check, keeps
    /// nothing on. Only the app a person started has one.
    public var displayHolder: (any DisplayHolder)?
    /// The window is made (it has a frame and a zoomed state) but never put on screen, and the app
    /// never takes the focus: the Debug app's checks in `just smoke`, which run while a person
    /// works.
    public var windowOffScreen = false
    /// The window is ordered in, so the page draws and hears events, where no person sees it, and
    /// stays there and clear for the whole run (`UnseenWindow`): the smoke check.
    public var windowUnseen = false

    public init(
        interfaceRoot: URL, devServerURL: URL? = nil, mediaResolver: any MediaResolver,
        commandHandler: @escaping BridgeCommandHandler, isDebugBuild: Bool
    ) {
        self.interfaceRoot = interfaceRoot
        self.devServerURL = devServerURL
        self.mediaResolver = mediaResolver
        self.commandHandler = commandHandler
        self.isDebugBuild = isDebugBuild
    }

    /// The dev server only in Debug builds with `SQUURL_UI_DEV=1`; Release always loads the
    /// bundle.
    public static func devServer(environment: [String: String], isDebugBuild: Bool) -> URL? {
        isDebugBuild && environment["SQUURL_UI_DEV"] == "1" ? devServerURL : nil
    }

    /// `SQUURL_FRAME_PROBE=1` turns the frame probe on in any build.
    public static func frameProbe(environment: [String: String]) -> Bool {
        environment["SQUURL_FRAME_PROBE"] == "1"
    }
}

/// Resolves nothing. Used until the store provides a real resolver.
public struct NoMediaResolver: MediaResolver {
    public init() {}
    public func resolve(_ ref: MediaRef) async -> URL? { nil }
}
