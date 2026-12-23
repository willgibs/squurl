import Foundation
import SquurlModels
import Testing

/// A saved PDF that takes the process down is not opened again by itself. The process here is the
/// real program, and it is really killed while the PDF is open.
@Suite(.serialized) struct PDFCrashTests {
    /// One page with so many lines on it that drawing it takes a while.
    static func slowPDF() -> Data {
        var content = "0.2 w\n"
        for n in 0..<900_000 {
            content += "\(n % 612) \((n * 7) % 792) m \((n * 13) % 612) \((n * 29) % 792) l S\n"
        }
        var file = Data("%PDF-1.4\n".utf8)
        var places: [Int] = []
        for object in [
            "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>",
            "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R>>",
            "<</Length \(content.utf8.count)>>stream\n\(content)\nendstream",
        ] {
            places.append(file.count)
            file += Data("\(places.count) 0 obj\(object)endobj\n".utf8)
        }
        let table = file.count
        file += Data("xref\n0 5\n0000000000 65535 f \n".utf8)
        for place in places {
            file += Data((String(repeating: "0", count: 10) + "\(place)").suffix(10).utf8)
            file += Data(" 00000 n \n".utf8)
        }
        file += Data("trailer<</Size 5/Root 1 0 R>>\nstartxref\n\(table)\n%%EOF\n".utf8)
        return file
    }

    /// `squurl rpc --stdio` on one library, with a session of the app and one of an agent.
    struct Host {
        let process: LineProcess
        let library: URL

        init(_ library: URL) async throws {
            self.library = library
            process = try LineProcess(
                try #require(MCPCommandTests.executable, "squurl beside the tests"),
                ["rpc", "--stdio", "--library", library.path],
                environment: ["HOME": library.deletingLastPathComponent().path])
            process.send(
                #"open app {"name":"app","kind":"app","scopes":["read","add","organize","settings","destroy"]}"#
            )
            process.send(#"open agent {"name":"agent","kind":"agent","scopes":["read"]}"#)
            _ = try await process.line { $0.hasPrefix("opened agent") }
        }

        func call(_ session: String, _ command: String, _ params: String) async throws -> [String:
            Any]
        {
            let id = UUID().uuidString
            process.send(
                #"req \#(session) {"v":1,"id":"\#(id)","command":"\#(command)","params":\#(params)}"#
            )
            let line = try await process.line { $0.hasPrefix("res \(session)") && $0.contains(id) }
            let json = String(line.dropFirst("res \(session) ".count))
            let answer = try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any]
            return try #require(answer?["result"] as? [String: Any], "\(line)")
        }

        func state(_ session: String, _ id: String) async throws -> String? {
            try await call(session, "items.pages", #"{"id":"\#(id)"}"#)["state"] as? String
        }

        func idle() async throws {
            process.send("idle app")
            _ = try await process.line(within: .seconds(60)) { $0.hasPrefix("idle app") }
        }

        /// The PDFs that are open now, by the notes on the disk.
        var open: [String] {
            let folder = library.appending(path: "derived/.opening").path
            return (try? FileManager.default.contentsOfDirectory(atPath: folder)) ?? []
        }

        /// Kills the process, with no warning, once it has had the PDF open for a moment.
        func killWhileOpen(_ id: String) async throws {
            let end = ContinuousClock.now + .seconds(60)
            var seen = 0
            while seen < 20, ContinuousClock.now < end {
                seen = open.contains(id) ? seen + 1 : 0
                try await Task.sleep(for: .milliseconds(2))
            }
            try #require(seen >= 20, "the PDF was never open for long")
            process.stop()
            #expect(open == [id])
        }
    }

    @Test(.timeLimit(.minutes(4))) func aPDFOpenWhenTheProcessDiesIsNotOpenedAgainByItself()
        async throws
    {
        let folder = FileManager.default.temporaryDirectory.appending(path: "squurl-\(UUID())")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let pdf = folder.appending(path: "slow.pdf")
        try Self.slowPDF().write(to: pdf)
        let library = folder.appending(path: "Test.squurllibrary")

        var host = try await Host(library)
        let added = try await host.call(
            "app", "items.add", #"{"inputs":[{"kind":"file","path":"\#(pdf.path)"}]}"#)
        let id = try #require(
            (added["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
        try await host.killWhileOpen(id)

        // The next start sets it aside, does nothing with it, and an agent's asking changes nothing.
        host = try await Host(library)
        #expect(host.open.isEmpty)
        try await host.idle()
        #expect(try await host.state("agent", id) == "unreadable")
        try await host.idle()
        #expect(host.open.isEmpty)
        // The person opens it: tried once more, and it ends the process again.
        _ = try await host.state("app", id)
        try await host.killWhileOpen(id)

        // Now not even that opens it.
        host = try await Host(library)
        defer { host.process.stop() }
        #expect(try await host.state("app", id) == "unreadable")
        try await host.idle()
        #expect(try await host.state("app", id) == "unreadable")
        #expect(host.open.isEmpty)
        // Its record and its file are there as ever.
        let items = try await host.call("app", "items.get", #"{"ids":["\#(id)"]}"#)["items"]
        #expect((items as? [[String: Any]])?.first?["fileName"] as? String == "slow.pdf")
    }
}
