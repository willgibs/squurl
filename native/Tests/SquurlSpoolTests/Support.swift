import Darwin
import Foundation
import SquurlModels

@testable import SquurlSpool

/// A temporary folder removed when the value is released.
final class TempDir: Sendable {
    let url: URL

    init() throws {
        // Resolved, so paths compare with what the spool reports (`/private/var/...`).
        var base = FileManager.default.temporaryDirectory
        if let resolved = realpath(base.path, nil) {
            base = URL(fileURLWithPath: String(cString: resolved), isDirectory: true)
            free(resolved)
        }
        url = base.appending(
            path: "squurl-spool-tests-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    }

    deinit {
        // Tests leave folders with odd modes; open them up before removing.
        if let paths = FileManager.default.enumerator(atPath: url.path) {
            for case let path as String in paths { chmod(url.appending(path: path).path, 0o700) }
        }
        try? FileManager.default.removeItem(at: url)
    }
}

/// Spool limits for tests: the machine's free space never decides an outcome.
func testLimits() -> Spool.Limits {
    var limits = Spool.Limits()
    limits.minimumFreeBytes = 0
    return limits
}

/// A spool under a fresh temporary folder, at `Inbox/` inside it.
func makeSpool(_ dir: TempDir, now: @escaping @Sendable () -> Date = { Date() }) -> Spool {
    Spool(root: dir.url.appending(path: "Inbox"), limits: testLimits(), now: now)
}

/// An `items.add` draft with one note and, if given, one image payload `0.png`.
func draft(note: String = "hello", png: Data? = nil) -> SpoolDraft {
    var inputs: [API.JSONValue] = [.object(["kind": .string("note"), "text": .string(note)])]
    var payloads: [String: Data] = [:]
    if let png {
        inputs.insert(
            .object([
                "kind": .string("spoolFile"), "file": .string("0.png"),
                "mime": .string("image/png"),
                "sourceUrl": .string("https://example.com/work"),
            ]), at: 0)
        payloads["0.png"] = png
    }
    return SpoolDraft(
        command: .itemsAdd, params: ["inputs": .array(inputs)], payloads: payloads,
        sourceApp: "Google Chrome")
}

extension Spool {
    func folder(_ name: String) -> URL { root.appending(path: name, directoryHint: .isDirectory) }

    func names(_ folder: String) -> [String] {
        ((try? FileManager.default.contentsOfDirectory(atPath: self.folder(folder).path)) ?? [])
            .sorted()
    }

    /// Writes an entry folder by hand into `new/` (the hostile-writer path).
    func plant(_ id: String, json: String, files: [String: Data] = [:]) throws {
        let folder = self.folder("new").appending(path: id, directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data(json.utf8).write(to: folder.appending(path: "entry.json"))
        for (name, data) in files { try data.write(to: folder.appending(path: name)) }
    }

    /// Claims and loads `id`, returning the failure reason or nil on success.
    func claimAndLoad(_ id: String) throws -> String? {
        guard try claim(id) == .claimed else { return "not_claimed" }
        switch load(id) {
        case .success: return nil
        case .failure(let failure): return failure.reason
        }
    }
}
