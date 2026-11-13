import AppKit
import SquurlShell

/// The thin app: builds the shell configuration and hands everything else to `ShellHost`.
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private let smoke: Bool
    private var host: ShellHost?
    private var smokeMediaFolder: URL?

    init(smoke: Bool) {
        self.smoke = smoke
    }

    private static var isDebugBuild: Bool {
        #if DEBUG
            true
        #else
            false
        #endif
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        installMenu()
        let environment = ProcessInfo.processInfo.environment
        guard let interfaceRoot = Bundle.main.resourceURL?.appending(path: "ui") else {
            fatalError("the app bundle has no Resources folder")
        }

        var resolver: any MediaResolver = NoMediaResolver()
        if smoke {
            do {
                let folder = try ShellSmoke.makeMediaFolder()
                smokeMediaFolder = folder
                resolver = DirectoryMediaResolver(root: folder)
            } catch {
                print("smoke: FAIL could not create media fixture: \(error)")
                exit(1)
            }
        } else if let folder = environment["SQUURL_MEDIA_DIR"] {
            // Demo only, until the store provides the real resolver.
            resolver = DirectoryMediaResolver(
                root: URL(filePath: folder, directoryHint: .isDirectory))
        }

        var configuration = ShellConfiguration(
            interfaceRoot: interfaceRoot,
            devServerURL: smoke
                ? nil
                : ShellConfiguration.devServer(
                    environment: environment, isDebugBuild: Self.isDebugBuild),
            mediaResolver: resolver,
            commandHandler: { command, _ in
                // The core plugs in here once it exists.
                throw BridgeError.unavailable("the core is not connected yet (\(command))")
            },
            isDebugBuild: Self.isDebugBuild)
        configuration.frameProbe = ShellConfiguration.frameProbe(environment: environment)
        configuration.ephemeralDataStore = smoke

        let host = ShellHost(configuration: configuration)
        self.host = host
        host.start(activate: !smoke)
        if smoke { runSmoke(host) }
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        host?.terminationReply() ?? .terminateNow
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        true
    }

    func applicationWillTerminate(_ notification: Notification) {
        host?.tearDown()
    }

    private func runSmoke(_ host: ShellHost) {
        // A watchdog off the main thread, so a wedged main thread still fails the run.
        DispatchQueue.global().asyncAfter(deadline: .now() + 20) {
            print("smoke: FAIL timed out after 20 s")
            exit(2)
        }
        Task {
            let result = await ShellSmoke.run(host: host)
            print(result.report)
            if let folder = smokeMediaFolder { try? FileManager.default.removeItem(at: folder) }
            host.tearDown()
            exit(result.passed ? 0 : 1)
        }
    }

    private func installMenu() {
        let mainMenu = NSMenu()

        let appMenu = NSMenu()
        appMenu.addItem(
            withTitle: "Hide Squurl", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(.separator())
        appMenu.addItem(
            withTitle: "Quit Squurl", action: #selector(NSApplication.terminate(_:)),
            keyEquivalent: "q")
        mainMenu.addItem(submenu: appMenu, title: "Squurl")

        // Text fields in the page need these for the standard shortcuts to work.
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(
            withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(
            withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        mainMenu.addItem(submenu: editMenu, title: "Edit")

        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(
            withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)),
            keyEquivalent: "m")
        windowMenu.addItem(
            withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowMenu.addItem(
            withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        mainMenu.addItem(submenu: windowMenu, title: "Window")
        NSApplication.shared.windowsMenu = windowMenu

        NSApplication.shared.mainMenu = mainMenu
    }
}

extension NSMenu {
    fileprivate func addItem(submenu: NSMenu, title: String) {
        let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        item.submenu = submenu
        addItem(item)
    }
}
