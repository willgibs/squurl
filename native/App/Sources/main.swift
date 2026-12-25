import AppKit
import SquurlShell
import SquurlShellChecks

// Top-level code in main.swift runs on the main actor. The global keeps the delegate alive.

// A write to a program that is gone, a helper or a client of the socket, fails and does not end the
// app. What it starts has the signal as ever: Process gives every one back, and PDFChild does too.
signal(SIGPIPE, SIG_IGN)

// First of all, so a SIGTERM or SIGINT during launch quits as Quit does instead of killing the
// app. The handler runs from the main queue, which drains only once the app runs, by which time
// the delegate is set.
var delegate: AppDelegate?
let signals = TerminationSignals { delegate?.quit(on: $0) }

// Nil for a person's copy. One that was started for a check is not in the Dock and is never seen
// (LaunchMode).
let checks = LaunchMode(arguments: CommandLine.arguments).map { ChecksRunner($0) }
let temporaryPaths = checks?.temporaryPaths()
let paths = temporaryPaths ?? ServicePaths.standard()
// One copy per support folder: a copy started while another serves the same folder brings that
// one forward and quits before it shows anything (SingleInstance). A check's temporary folder is
// its own.
let claim = temporaryPaths == nil ? SingleInstance.claim(paths.socket) : nil
checks?.startQuietly()
if case .handOver = claim {
    SingleInstance.handOver(paths.socket)
    exit(0)
}
let appDelegate = AppDelegate(checks: checks, paths: paths, claim: claim)
delegate = appDelegate
NSApplication.shared.delegate = appDelegate
NSApplication.shared.setActivationPolicy(checks?.policy ?? .regular)
NSApplication.shared.run()
