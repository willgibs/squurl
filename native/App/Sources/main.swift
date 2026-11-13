import AppKit

// Top-level code in main.swift runs on the main actor. The global keeps the delegate alive.
let delegate = AppDelegate()
NSApplication.shared.delegate = delegate
NSApplication.shared.setActivationPolicy(.regular)
NSApplication.shared.run()
