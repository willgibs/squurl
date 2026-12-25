import Foundation
import Synchronization

/// The program that reads PDFs, and the wall it is put behind.
///
/// The program is `squurl`, started with a first word of its own: it lies beside everything that
/// has a library open (in the app, on the command line, beside the tests), signed as it is. The
/// wall is a sandbox put up by `sandbox-exec`, which lets the helper read the system's own files
/// and the folders with fonts, and nothing else: no other file, no network, no writing, no program.
/// macOS calls the tool deprecated; docs/adr/0015 says why it is used all the same.
public final class PDFTool: Sendable {
    /// The one everything uses.
    public static let standard = PDFTool()
    /// The same program, started to draw SVGs (`SVGReader`). It stands behind no wall of ours: it
    /// starts processes of WebKit's, and those that see the file have one of macOS's.
    public static let drawing = PDFTool(word: SVGWire.word, greeting: SVGWire.greeting)

    private let helper: URL?
    private let fence: String
    private let word: String
    let greeting: Data
    /// How long the helper may take to start. On a busy Mac that is much more than the 20 ms it
    /// needs.
    let startLimit: Duration
    /// A helper that is too slow was kept by its PDF when it had a processor for this part of its
    /// time or more.
    let ownShare: Double
    /// How much of the time a question is given it has, so that a test can say which one takes too
    /// long, however fast the Mac is.
    let limit: @Sendable (PDFAsk, Duration) -> Duration
    static let late = "the program that reads PDFs did not start in time"
    /// Whether the wall stands, once that is known.
    private let judged = Mutex<Bool?>(nil)

    /// All but `helper`: only tests name others.
    init(
        helper: URL? = PDFTool.find(), fence: String = "/usr/bin/sandbox-exec",
        startLimit: Duration = .seconds(30), ownShare: Double = 0.5,
        limit: @escaping @Sendable (PDFAsk, Duration) -> Duration = { $1 },
        word: String = PDFWire.word, greeting: Data = PDFWire.greeting
    ) {
        (self.word, self.greeting) = (word, greeting)
        (self.startLimit, self.ownShare, self.limit) = (startLimit, ownShare, limit)
        // As the wall knows it: Foundation would leave the "/private" off that macOS runs a
        // downloaded app from.
        self.helper = helper.flatMap { helper in
            guard let path = realpath(helper.path, nil) else { return helper }
            defer { free(path) }
            return URL(fileURLWithPath: String(cString: path))
        }
        self.fence = fence
    }

    private static func find() -> URL? {
        let program = Bundle.main.executableURL?.resolvingSymlinksInPath()
        if program?.lastPathComponent == "squurl" { return program }
        let bundle = Bundle(for: PDFTool.self).bundleURL
        var places = [
            bundle.appending(path: "Contents/Helpers/squurl"), bundle.appending(path: "squurl"),
        ]
        #if DEBUG
            // The tests are a bundle beside the programs that were built with them.
            places.append(bundle.deletingLastPathComponent().appending(path: "squurl"))
        #endif
        return places.first { FileManager.default.isExecutableFile(atPath: $0.path) }
    }

    /// How the helper is started: the program and its arguments.
    struct Start {
        var program: String
        var arguments: [String]
    }

    func start(walled: Bool, as role: PDFWire.Role, limit megabytes: Int) throws(PDFTrouble)
        -> Start
    {
        guard let helper, FileManager.default.isExecutableFile(atPath: helper.path) else {
            throw .noHelper("the program that reads PDFs is missing")
        }
        let own = [helper.path, word, role.rawValue, String(megabytes)]
        guard walled else { return Start(program: helper.path, arguments: own) }
        let fonts = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Fonts")
        return Start(
            program: fence,
            arguments: [
                fence, "-D", "HELPER=\(helper.path)", "-D", "FONTS=\(fonts.path)", "-p", Self.wall,
            ] + own)
    }

    /// What the helper may do. PDFKit asks for the fonts a PDF names and does not carry, and falls
    /// over when it cannot see where its own program lies. The denials take back what "system.sb"
    /// allows and no PDF needs: starting the services that lie in macOS's frameworks, and looking at
    /// other programs. A word here that a macOS does not know takes the whole wall down there, so
    /// only those that Apple's own profiles are full of are used.
    private static let wall = """
        (version 1)
        (deny default)
        (import "system.sb")
        (allow mach-lookup (global-name "com.apple.fonts"))
        (allow file-read* (subpath "/Library/Fonts") (subpath (param "FONTS")))
        (allow process-exec* (literal (param "HELPER")))
        (allow file-read* file-map-executable (literal (param "HELPER")))
        (allow file-read-metadata (path-ancestors (param "HELPER")))
        (deny mach-lookup (xpc-service-name-prefix ""))
        (deny process-info*)
        (allow process-info* (target self))
        """

    /// Whether the wall stands on this Mac, and PDFs can be read behind it. Judged once, by a helper
    /// that is given no PDF and reads one of its own, before any other is started: how one ended
    /// that had a PDF in hand is never asked, or a PDF could have the wall taken down. Without a
    /// wall PDFs are still read in the helper.
    ///
    /// Throws when it cannot be said, and is asked again next time: the helper does not start
    /// without a wall either, or this Mac is too busy to answer.
    func stands(log: (String) -> Void) throws(PDFTrouble) -> Bool {
        let (stands, new) = try judged.withLock { known throws(PDFTrouble) -> (Bool, Bool) in
            if let known { return (known, false) }
            let stands = try judge()
            known = stands
            return (stands, true)
        }
        if new, !stands {
            log("PDFs are read without a sandbox: they cannot be behind that of \(fence) here.")
        }
        return stands
    }

    private func judge() throws(PDFTrouble) -> Bool {
        // Without the program there is nothing to judge.
        _ = try start(walled: false, as: .trial, limit: PDFReader.megabytes)
        // Three times, farther and farther apart, with a bare one between that shows the helper
        // itself to be sound: one that failed for a moment's reason is no word on the wall.
        for pause in [0, 500_000, 2_000_000] as [UInt32] {
            usleep(pause)
            if let walled = try starts(walled: true) { return walled }
            guard try starts(walled: false) != nil else {
                throw .noHelper("the program that reads PDFs does not start")
            }
        }
        return false
    }

    /// Whether the helper says it is behind a wall; nil when it does not start.
    private func starts(walled: Bool) throws(PDFTrouble) -> Bool? {
        do {
            return try PDFChild(self, walled: walled, as: .trial, reading: nil).walled
        } catch .tooSlow {
            throw .notNow(Self.late)
        } catch {
            return nil
        }
    }
}

/// Why there is no answer, when it is not the PDF's own.
enum PDFTrouble: Error, Equatable {
    /// The PDF brought its helper down: it took more memory than it may, or made macOS fall over.
    case ended(memory: Bool)
    /// It took longer than it may.
    case tooSlow
    /// There is no helper to ask. Says nothing of the PDF.
    case noHelper(String)
    /// This Mac had no time for it, or stopped the helper from outside. Says nothing of the PDF
    /// either, and will pass.
    case notNow(String)

    /// What there is to say when it is not the PDF's own trouble.
    var passing: String? {
        switch self {
        case .noHelper(let why), .notNow(let why): why
        case .ended, .tooSlow: nil
        }
    }
}
