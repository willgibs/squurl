import Foundation
import SquurlIPC
import Synchronization
import Testing

@testable import SquurlShell

/// One copy per support folder, on temporary folders only (never the person's socket or lock).
@Suite struct SingleInstanceTests {
    /// Short, so a socket path under it fits `sun_path`.
    static func folder() -> URL {
        URL(filePath: NSTemporaryDirectory()).appending(
            path: "si\(UInt32.random(in: 0...UInt32.max))", directoryHint: .isDirectory)
    }

    static func location(_ folder: URL) -> SocketLocation {
        SocketLocation(supportFolder: folder.path(percentEncoded: false), fallbackFolder: nil)
    }

    /// The first copy serves; a second on the same folder hands over; once the first has gone, the
    /// next copy serves. `flock` belongs to the open file, so this holds within one process too.
    @Test func theFirstServesAndASecondHandsOver() throws {
        let root = Self.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let location = Self.location(root)
        var first: SingleInstance.Claim? = SingleInstance.claim(location)
        #expect(first?.lock != nil)
        guard case .handOver = SingleInstance.claim(location) else {
            Issue.record("a second copy on the same folder did not hand over")
            return
        }
        first = nil
        #expect(first == nil)
        let next = SingleInstance.claim(location)
        #expect(next.lock != nil)
        // The lock file stays on disk on purpose.
        #expect(FileManager.default.fileExists(atPath: location.lockFile))
    }

    /// A debug session on a folder of its own is its own instance.
    @Test func anotherFolderIsAnotherInstance() {
        let (a, b) = (Self.folder(), Self.folder())
        defer { for url in [a, b] { try? FileManager.default.removeItem(at: url) } }
        let first = SingleInstance.claim(Self.location(a))
        let other = SingleInstance.claim(Self.location(b))
        #expect(first.lock != nil)
        #expect(other.lock != nil)
    }

    /// A lock that cannot be taken for another reason runs without serving, as before.
    @Test func anUnsafeLockRunsWithoutServing() throws {
        let root = Self.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let location = Self.location(root)
        // A claim that is let go at once prepares the folders.
        #expect(SingleInstance.claim(location).lock != nil)
        try FileManager.default.removeItem(atPath: location.lockFile)
        try FileManager.default.createSymbolicLink(
            atPath: location.lockFile, withDestinationPath: "/dev/null")
        guard case .runWithoutServing = SingleInstance.claim(location) else {
            Issue.record("a symbolic-link lock file was not refused")
            return
        }
    }

    /// The hand-over reaches the copy listening on the same folder, and not one on another.
    @MainActor @Test func theHandOverReachesOnlyTheSameFolder() async {
        let (same, other) = (Self.folder(), Self.folder())
        let bundleID = "com.squurl.test.\(UUID().uuidString)"
        let heard = Mutex<[String]>([])
        let queue = OperationQueue()
        let a = SingleInstance.listen(Self.location(same), bundleID: bundleID, queue: queue) {
            heard.withLock { $0.append("same") }
        }
        let b = SingleInstance.listen(Self.location(other), bundleID: bundleID, queue: queue) {
            heard.withLock { $0.append("other") }
        }
        defer {
            DistributedNotificationCenter.default().removeObserver(a)
            DistributedNotificationCenter.default().removeObserver(b)
        }
        SingleInstance.handOver(Self.location(same), bundleID: bundleID)
        for _ in 0..<500 where heard.withLock({ $0.isEmpty }) {
            try? await Task.sleep(for: .milliseconds(10))
        }
        try? await Task.sleep(for: .milliseconds(200))
        #expect(heard.withLock { $0 } == ["same"])
    }

    /// Anything that is not a request for this folder, in its canonical form, is ignored: another
    /// folder, no object, a huge one, a payload. The same folder named another way (through a
    /// link, with a trailing slash) is a request. A flood shows the window at most once per
    /// interval.
    @MainActor @Test func onlyARequestForThisFolderIsHeardAndAFloodIsGated() async throws {
        let folder = Self.folder()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let path = folder.path(percentEncoded: false)
        // The temporary folder is below /var, a link to /private/var.
        let other = SingleInstance.canonical(path) + "/"
        #expect(other != path)
        let bundleID = "com.squurl.test.\(UUID().uuidString)"
        let name = SingleInstance.showWindowName(bundleID: bundleID)
        let heard = Mutex(0)
        let token = SingleInstance.listen(
            Self.location(folder), bundleID: bundleID, queue: OperationQueue(),
            gate: SingleInstance.Gate(interval: .seconds(30))
        ) { heard.withLock { $0 += 1 } }
        defer { DistributedNotificationCenter.default().removeObserver(token) }
        let center = DistributedNotificationCenter.default()
        let forged: [(String?, [AnyHashable: Any]?)] = [
            (nil, nil), (path + "x", nil), (String(repeating: "/a", count: 50_000), nil),
            ("", ["frame": "0,0,1,1"]),
        ]
        for (object, info) in forged {
            center.postNotificationName(
                name, object: object, userInfo: info, deliverImmediately: true)
        }
        try await Task.sleep(for: .milliseconds(300))
        #expect(heard.withLock { $0 } == 0)
        // The real request, named another way, then a flood of them.
        SingleInstance.handOver(Self.location(URL(filePath: other)), bundleID: bundleID)
        for _ in 0..<500 where heard.withLock({ $0 == 0 }) {
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(heard.withLock { $0 } == 1)
        let start = ContinuousClock.now
        for _ in 0..<2000 {
            center.postNotificationName(
                name, object: SingleInstance.canonical(path), userInfo: ["x": 1],
                deliverImmediately: true)
        }
        try await Task.sleep(for: .milliseconds(500))
        #expect(heard.withLock { $0 } == 1)
        #expect(ContinuousClock.now - start < .seconds(20))
    }

    @Test func theGateAndTheRequestRule() {
        let gate = SingleInstance.Gate(interval: .milliseconds(500))
        let t = ContinuousClock.now
        #expect(gate.admits(t))
        #expect(!gate.admits(t + .milliseconds(499)))
        #expect(gate.admits(t + .milliseconds(500)))
        let folder = "/private/tmp/s"
        let name = Notification.Name("n")
        #expect(SingleInstance.isRequest(Notification(name: name, object: folder), for: folder))
        #expect(!SingleInstance.isRequest(Notification(name: name, object: nil), for: folder))
        #expect(!SingleInstance.isRequest(Notification(name: name, object: 7), for: folder))
        let huge = String(repeating: "a", count: 100_000)
        #expect(!SingleInstance.isRequest(Notification(name: name, object: huge), for: huge))
    }
}
