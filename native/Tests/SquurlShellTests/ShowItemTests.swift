import Foundation
import SquurlIPC
import Synchronization
import Testing

@testable import SquurlShell

/// Show in Squurl from the extension: the native host posts the hand-over notification with an
/// item id beside the support folder (native-host.md, "Show and open").
@Suite struct ShowItemTests {
    static let item = "itm_01JD3R5V8Q2W6Y9Z0A1B2C3D4E"

    /// Posts what the host posts (name, canonical folder, `item`) to a copy listening on a
    /// temporary support folder, and returns what it heard: "show", then the item if any.
    func heard(_ info: [AnyHashable: Any]?) async throws -> [String] {
        let folder = SingleInstanceTests.folder()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let bundleID = "com.squurl.test.\(UUID().uuidString)"
        let heard = Mutex<[String]>([])
        let token = SingleInstance.listen(
            SingleInstanceTests.location(folder), bundleID: bundleID, queue: OperationQueue(),
            show: { heard.withLock { $0.append("show") } },
            showItem: { item in heard.withLock { $0.append(item) } })
        defer { DistributedNotificationCenter.default().removeObserver(token) }
        DistributedNotificationCenter.default().postNotificationName(
            SingleInstance.showWindowName(bundleID: bundleID),
            object: SingleInstance.canonical(folder.path(percentEncoded: false)), userInfo: info,
            deliverImmediately: true)
        for _ in 0..<500 where heard.withLock({ $0.isEmpty }) {
            try await Task.sleep(for: .milliseconds(10))
        }
        try await Task.sleep(for: .milliseconds(100))
        return heard.withLock { $0 }
    }

    @Test func theItemIsShownAfterTheWindowComesForward() async throws {
        #expect(try await heard(["item": Self.item]) == ["show", Self.item])
    }

    @Test(arguments: [
        "itm_../../etc/hosts", "itm_81JD3R5V8Q2W6Y9Z0A1B2C3D4E", "col_01JD3R5V8Q2W6Y9Z0A1B2C3D4E",
        "itm_01jd3r5v8q2w6y9z0a1b2c3d4e", "",
    ])
    func aBadIdOnlyBringsTheWindowForward(id: String) async throws {
        #expect(try await heard(["item": id]) == ["show"])
    }

    @Test func aRequestWithNoItemOnlyBringsTheWindowForward() async throws {
        #expect(try await heard(nil) == ["show"])
        #expect(try await heard(["item": 7]) == ["show"])
    }
}
