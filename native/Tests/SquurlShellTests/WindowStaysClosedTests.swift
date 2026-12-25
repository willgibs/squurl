import AppKit
import Synchronization
import Testing

@testable import SquurlShell

/// What is kept for whoever looks at a list goes once the window has been closed for a while, and
/// stays while it is only closed and opened again.
@MainActor @Suite struct WindowStaysClosedTests {
    private final class Told: Sendable {
        private let times = Mutex(0)
        func tell() { times.withLock { $0 += 1 } }
        var count: Int { times.withLock { $0 } }
    }

    private func host(_ told: Told, after time: Duration) -> ShellHost {
        var configuration = ShellConfiguration(
            interfaceRoot: FileManager.default.temporaryDirectory.appending(path: "no-ui"),
            mediaResolver: NoMediaResolver(), commandHandler: { _, _ in "null" },
            isDebugBuild: false)
        configuration.ephemeralDataStore = true
        configuration.windowStaysClosed = { told.tell() }
        let host = ShellHost(configuration: configuration)
        host.closedForLong = time
        return host
    }

    @Test func itIsToldOnceTheWindowStaysClosed() async throws {
        let told = Told()
        let host = host(told, after: .milliseconds(50))
        let controller = host.makeWindow()
        #expect(told.count == 0)
        controller.window.close()
        for _ in 0..<400 where told.count == 0 { try await Task.sleep(for: .milliseconds(25)) }
        #expect(told.count == 1)
    }

    @Test func notWhenItIsBackBefore() async throws {
        let told = Told()
        let host = host(told, after: .milliseconds(400))
        let controller = host.makeWindow()
        host.isWindowShown = { _ in false }
        controller.window.close()
        // Out of sight it says that it is, and that changes nothing.
        let center = NotificationCenter.default
        center.post(name: NSWindow.didChangeOcclusionStateNotification, object: controller.window)
        host.isWindowShown = { _ in true }
        center.post(name: NSWindow.didBecomeKeyNotification, object: controller.window)
        try await Task.sleep(for: .milliseconds(800))
        #expect(told.count == 0)
        host.isWindowShown = { _ in false }
        center.post(name: NSWindow.willCloseNotification, object: controller.window)
        for _ in 0..<400 where told.count == 0 { try await Task.sleep(for: .milliseconds(25)) }
        #expect(told.count == 1)
    }
}
