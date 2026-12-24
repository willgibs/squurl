import Foundation
import SquurlModels
import Testing

/// Saved PDFs that bring down whatever reads them, saved into the real program: it goes on, and what
/// it had started to read them ends when it does.
@Suite(.serialized) struct PDFCrashTests {
    /// A PDF of these objects, the first of which is its root.
    private static func file(_ objects: [String]) -> Data {
        var file = Data("%PDF-1.4\n".utf8)
        var table = "xref\n0 \(objects.count + 1)\n0000000000 65535 f \n"
        for (number, object) in objects.enumerated() {
            let place = String(file.count)
            table += String(repeating: "0", count: 10 - place.count) + place + " 00000 n \n"
            file += Data("\(number + 1) 0 obj\(object)endobj\n".utf8)
        }
        let start = file.count
        table += "trailer<</Size \(objects.count + 1)/Root 1 0 R>>\nstartxref\n\(start)\n%%EOF\n"
        return file + Data(table.utf8)
    }

    /// One page with so many lines on it that drawing it takes a quarter of a minute.
    private static func slowPDF() -> Data {
        var content = "0.2 w\n"
        for n in 0..<900_000 {
            content += "\(n % 612) \((n * 7) % 792) m \((n * 13) % 612) \((n * 29) % 792) l S\n"
        }
        return file([
            "<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>",
            "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R>>",
            "<</Length \(content.utf8.count)>>stream\n\(content)\nendstream",
        ])
    }

    /// Pages in pages in pages: macOS runs out of stack as it counts them.
    private static func deepPDF() -> Data {
        let levels = 100_000
        return file(
            ["<</Type/Catalog/Pages 2 0 R>>"]
                + (0..<levels).map { "<</Type/Pages/Kids[\($0 + 3) 0 R]/Count 1>>" }
                + ["<</Type/Page/MediaBox[0 0 612 792]>>"])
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

        func add(_ pdf: URL) async throws -> String {
            let added = try await call(
                "app", "items.add", #"{"inputs":[{"kind":"file","path":"\#(pdf.path)"}]}"#)
            return try #require((added["outcomes"] as? [[String: Any]])?.first?["id"] as? String)
        }
    }

    private static func scratch() throws -> URL {
        let folder = FileManager.default.temporaryDirectory.appending(path: "squurl-\(UUID())")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    /// How long the processor has worked for it.
    private static func secondsOfWork(_ pid: pid_t) -> Double {
        var info = rusage_info_v4()
        let status = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) {
                proc_pid_rusage(pid, RUSAGE_INFO_V4, $0)
            }
        }
        var base = mach_timebase_info()
        mach_timebase_info(&base)
        return status == 0
            ? Double(info.ri_user_time) * Double(base.numer) / Double(base.denom) / 1e9 : 0
    }

    private static func isGone(_ pid: pid_t) -> Bool { kill(pid, 0) == -1 && errno == ESRCH }

    @Test(.timeLimit(.minutes(4))) func aPDFThatBringsItsReaderDownLeavesSquurlStanding()
        async throws
    {
        let folder = try Self.scratch()
        defer { try? FileManager.default.removeItem(at: folder) }
        let pdf = folder.appending(path: "deep.pdf")
        try Self.deepPDF().write(to: pdf)
        let library = folder.appending(path: "Test.squurllibrary")

        var host = try await Host(library)
        let id = try await host.add(pdf)
        try await host.idle()
        // A program's asking changes nothing; the person's has it tried once more.
        #expect(try await host.state("agent", id) == "unreadable")
        #expect(try await host.state("app", id) == "unreadable")
        #expect(host.process.children.isEmpty)
        // Its record and its file are there as ever.
        let items = try await host.call("app", "items.get", #"{"ids":["\#(id)"]}"#)["items"]
        #expect((items as? [[String: Any]])?.first?["fileName"] as? String == "deep.pdf")
        #expect(await host.process.finish() == 0)

        // From now on nobody has it read, and nothing is started for it.
        host = try await Host(library)
        defer { host.process.stop() }
        try await host.idle()
        #expect(try await host.state("app", id) == "unreadable")
        #expect(host.process.children.isEmpty)
    }

    /// ImageIO opens PDFs too. One that is called a picture, also with a line break before it, goes
    /// to none of the places that read pictures: thumbnails, sizes, and what a picture shows.
    @Test(.timeLimit(.minutes(4)), arguments: ["png", "heic", "svg", "ai", "gif"])
    func aPDFUnderAPicturesNameLeavesSquurlStanding(_ name: String) async throws {
        let folder = try Self.scratch()
        defer { try? FileManager.default.removeItem(at: folder) }
        let host = try await Host(folder.appending(path: "Test.squurllibrary"))
        defer { host.process.stop() }
        for (count, front) in ["", "\n"].enumerated() {
            let picture = folder.appending(path: "\(count).\(name)")
            try (Data(front.utf8) + Self.deepPDF()).write(to: picture)
            let id = try await host.add(picture)
            try await host.idle()
            // What a picture shows is read after it is there.
            for _ in 1...20 {
                try await Task.sleep(for: .milliseconds(25))
                _ = try await host.call("app", "items.get", #"{"ids":["\#(id)"]}"#)
            }
        }
    }

    @Test(.timeLimit(.minutes(4))) func whatReadsPDFsEndsWithSquurlAlsoWhenThatIsKilled()
        async throws
    {
        let folder = try Self.scratch()
        defer { try? FileManager.default.removeItem(at: folder) }
        let pdf = folder.appending(path: "slow.pdf")
        try Self.slowPDF().write(to: pdf)
        let library = folder.appending(path: "Test.squurllibrary")

        var host = try await Host(library)
        let id = try await host.add(pdf)
        // Killed, with no warning, in the middle of the drawing.
        let end = ContinuousClock.now + .seconds(60)
        while host.process.children.allSatisfy({ Self.secondsOfWork($0) < 0.5 }),
            ContinuousClock.now < end
        {
            try await Task.sleep(for: .milliseconds(5))
        }
        let children = host.process.children
        try #require(children.contains { Self.secondsOfWork($0) >= 0.5 })
        host.process.stop()
        // At once, not when the page is done.
        let soon = ContinuousClock.now + .seconds(5)
        while !children.allSatisfy(Self.isGone), ContinuousClock.now < soon {
            try await Task.sleep(for: .milliseconds(5))
        }
        #expect(children.allSatisfy(Self.isGone))
        for child in children where !Self.isGone(child) { kill(child, SIGKILL) }

        // That is not held against the PDF: it is still to be read.
        host = try await Host(library)
        defer { host.process.stop() }
        #expect(try await host.state("agent", id) != "unreadable")
    }
}
