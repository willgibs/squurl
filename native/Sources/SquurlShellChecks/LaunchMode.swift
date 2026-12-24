import AppKit
import SquurlShell

/// Which of the checks this copy was started for; nil is a copy that a person started.
///
/// None of them may be noticed by the person at the Mac: they are not in the Dock, never take the
/// focus, and their window is never shown or ordered in where nobody sees it (`UnseenWindow`). The
/// one exception is `--bench-window`, which a person runs by hand to time drawn frames.
public enum LaunchMode: Sendable {
    /// `--smoke` (`just smoke`): runs the smoke check and exits with its result (`ShellSmoke`).
    case smoke
    /// `--bench`, `--bench-launch`, `--bench-ingest <folder>` and `--bench-window`: the app's half
    /// of `just bench` (`ShellBench`), on the library the bench made (`--library`).
    /// `--bench-boards` is `just bench-boards` (`ShellBoardsBench`).
    case bench(ShellBench.Options)
    /// `--pictures <folder>`, a debug build only (`just pictures`): seeds the library and writes
    /// pictures of the window's states into the folder (`ShellPictures`), on a support folder
    /// named by SQUURL_SUPPORT.
    case pictures(URL)
    /// `--off-screen`, a debug build only: an ordinary copy whose window is made and never shown,
    /// for the Debug app's checks in `just smoke`.
    case offScreen

    public init?(arguments: [String]) {
        func value(_ name: String) -> URL? {
            arguments.firstIndex(of: name).flatMap {
                $0 + 1 < arguments.count
                    ? URL(fileURLWithPath: arguments[$0 + 1], isDirectory: true) : nil
            }
        }
        if arguments.contains("--smoke") {
            self = .smoke
            return
        }
        if arguments.contains(where: { $0.hasPrefix("--bench") }) {
            var options = ShellBench.Options()
            options.launchOnly = arguments.contains("--bench-launch")
            options.frames = arguments.contains("--bench-window")
            options.ingest = value("--bench-ingest")
            options.readBoards(arguments)
            self = .bench(options)
            return
        }
        #if DEBUG
            if let folder = value("--pictures") {
                self = .pictures(folder)
                return
            }
            if arguments.contains("--off-screen") {
                self = .offScreen
                return
            }
        #endif
        return nil
    }

    /// An accessory app becomes active when it asks, and AppKit asks for it when a file is opened
    /// with it (smoke-debug.sh does that). A prohibited one cannot, but the system then keeps its
    /// window out of the window list, where its page would not draw: for the copy whose window is
    /// never shown at all.
    public var policy: NSApplication.ActivationPolicy {
        if case .offScreen = self { .prohibited } else { .accessory }
    }

    /// Serves from a temporary support folder of its own, never from the person's.
    public var isTemporary: Bool {
        switch self {
        case .smoke, .bench: true
        case .pictures, .offScreen: false
        }
    }

    /// The window is made but not shown by the host, and the run says on its error output what the
    /// app heard. The pictures and the boards bench order it in themselves.
    var isOffScreen: Bool {
        switch self {
        case .smoke: false
        case .bench(let options): !options.frames
        case .pictures, .offScreen: true
        }
    }

    /// The window is ordered in where nobody sees it, or not at all; the host then neither shows it
    /// nor takes the focus, whatever it is asked (`ShellHost.start`, `showWindow`).
    func hideWindow(in configuration: inout ShellConfiguration) {
        configuration.windowUnseen = isSmoke
        configuration.windowOffScreen = isOffScreen
    }

    var isSmoke: Bool { if case .smoke = self { true } else { false } }
}
