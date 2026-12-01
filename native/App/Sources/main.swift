import AppKit
import SquurlShell

// Top-level code in main.swift runs on the main actor. The global keeps the delegate alive.
// `--smoke` runs the headless smoke check and exits with its result (see ShellSmoke); it runs as
// an accessory app so it neither takes focus nor shows in the Dock.

// First of all, so a SIGTERM or SIGINT during launch quits as Quit does instead of killing the
// app. The handler runs from the main queue, which drains only once the app runs, by which time
// the delegate is set.
var delegate: AppDelegate?
let signals = TerminationSignals { delegate?.quit(on: $0) }

let smoke = CommandLine.arguments.contains("--smoke")
// `--off-screen`, honoured by a debug build only: the window is made but never shown and the app
// never takes the focus or a Dock icon, so the Debug app's checks in `just smoke` leave the person
// at the Mac undisturbed.
#if DEBUG
    let offScreen = CommandLine.arguments.contains("--off-screen")
#else
    let offScreen = false
#endif
// One copy per support folder: a copy started while another serves the same folder brings that
// one forward and quits before it shows anything (SingleInstance). The smoke run has a folder of
// its own.
let paths: ServicePaths? = smoke ? nil : ServicePaths.standard()
let claim = paths.map { SingleInstance.claim($0.socket) }
if offScreen { NSApplication.shared.setActivationPolicy(.accessory) }
if let paths, case .handOver = claim {
    SingleInstance.handOver(paths.socket)
    exit(0)
}
let appDelegate = AppDelegate(smoke: smoke, offScreen: offScreen, paths: paths, claim: claim)
delegate = appDelegate
NSApplication.shared.delegate = appDelegate
NSApplication.shared.setActivationPolicy(smoke || offScreen ? .accessory : .regular)
NSApplication.shared.run()
