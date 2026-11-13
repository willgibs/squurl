import AppKit

// Top-level code in main.swift runs on the main actor. The global keeps the delegate alive.
// `--smoke` runs the headless smoke check and exits with its result (see ShellSmoke); it runs as
// an accessory app so it neither takes focus nor shows in the Dock.
let smoke = CommandLine.arguments.contains("--smoke")
let delegate = AppDelegate(smoke: smoke)
NSApplication.shared.delegate = delegate
NSApplication.shared.setActivationPolicy(smoke ? .accessory : .regular)
NSApplication.shared.run()
