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
}
