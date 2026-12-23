import AppKit
import SquurlShell

// Top-level code in main.swift runs on the main actor. The global keeps the delegate alive.
// `--smoke` runs the smoke check and exits with its result (see ShellSmoke); it runs as an accessory
// app, not in the Dock, and its window is never seen and never activates it (UnseenWindow).

// First of all, so a SIGTERM or SIGINT during launch quits as Quit does instead of killing the
// app. The handler runs from the main queue, which drains only once the app runs, by which time
// the delegate is set.
var delegate: AppDelegate?
let signals = TerminationSignals { delegate?.quit(on: $0) }

let smoke = CommandLine.arguments.contains("--smoke")
// `--off-screen`, honoured by a debug build only: the window is made but never shown and the app
// never takes the focus or a Dock icon, so the Debug app's checks in `just smoke` leave the person
// at the Mac undisturbed.
// `--pictures <folder>`, a debug build only (`just pictures`): seeds the library and writes pictures
// of the window's states into the folder (ShellPictures). Like `--off-screen` the app never takes
// the focus or a Dock icon; it runs only on a support folder named by SQUURL_SUPPORT.
#if DEBUG
    let pictures: URL? = CommandLine.arguments.firstIndex(of: "--pictures").flatMap {
        $0 + 1 < CommandLine.arguments.count
            ? URL(fileURLWithPath: CommandLine.arguments[$0 + 1], isDirectory: true) : nil
    }
    let offScreen = CommandLine.arguments.contains("--off-screen") || pictures != nil
#else
    let pictures: URL? = nil
    let offScreen = false
#endif
if pictures != nil, !ShellPictures.supportNamed {
    print("pictures: FAIL --pictures runs only on a support folder of its own (see pictures.sh)")
    exit(64)
}
// `--bench`, `--bench-launch`, `--bench-ingest <folder>` and `--bench-window`: the app's half of
// `just bench` (ShellBench), on a temporary support folder and the library the bench made
// (`--library`). An accessory app like the smoke run; only `--bench-window`, which a person runs
// by hand, puts the window on the screen. `--bench-boards` is `just bench-boards` (ShellBoardsBench).
let arguments = CommandLine.arguments
var bench: ShellBench.Options?
if arguments.contains(where: { $0.hasPrefix("--bench") }) {
    var options = ShellBench.Options()
    options.launchOnly = arguments.contains("--bench-launch")
    options.frames = arguments.contains("--bench-window")
    if let at = arguments.firstIndex(of: "--bench-ingest"), at + 1 < arguments.count {
        options.ingest = URL(fileURLWithPath: arguments[at + 1], isDirectory: true)
    }
    options.readBoards(arguments)
    bench = options
}
let quiet = smoke || offScreen || bench != nil
// One copy per support folder: a copy started while another serves the same folder brings that
// one forward and quits before it shows anything (SingleInstance). The smoke run has a folder of
// its own.
let paths: ServicePaths? = smoke || bench != nil ? nil : ServicePaths.standard()
let claim = paths.map { SingleInstance.claim($0.socket) }
// An accessory app becomes active when it asks, and AppKit asks for it when a file is opened with it
// (smoke-debug.sh does that). A prohibited one cannot, but the system then keeps its window out of
// the window list, where its page would not draw: for the copies whose window is never shown at all.
let policy: NSApplication.ActivationPolicy =
    !quiet ? .regular : offScreen && pictures == nil ? .prohibited : .accessory
if quiet { QuietLaunch.start(as: policy) }
if let paths, case .handOver = claim {
    SingleInstance.handOver(paths.socket)
    exit(0)
}
let appDelegate = AppDelegate(
    smoke: smoke, offScreen: offScreen || (bench != nil && bench?.frames != true), bench: bench,
    pictures: pictures, paths: paths, claim: claim)
delegate = appDelegate
NSApplication.shared.delegate = appDelegate
NSApplication.shared.setActivationPolicy(policy)
NSApplication.shared.run()
