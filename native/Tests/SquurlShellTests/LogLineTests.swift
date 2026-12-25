import Foundation
import SquurlStore
import Testing

@testable import SquurlShell

/// What the Mac's log hears in public: what failed, and nobody's names.
@Suite struct LogLineTests {
    static let home = "/Users/somebody"

    @Test func aPathIsItsEndingAlone() {
        let lines: [(String, String)] = [
            ("inbox: \(Self.home)/Desktop/My plans (2).png", "inbox: ….png"),
            (
                "not moved: \"\(Self.home)/a b/c.jpeg\", tried twice",
                "not moved: \"….jpeg\", tried twice"
            ),
            ("open ~/Pictures/Private", "open …"),
            ("\(Self.home)/a.png: Permission denied", "…"),
            ("NSFilePath=\(Self.home)/a.mov", "NSFilePath=….mov"),
            ("outsideFileRoots(\"Contract.pdf\")", "outsideFileRoots(\"….pdf\")"),
            ("The file “Contract.pdf” couldn’t be opened.", "The file “…” couldn’t be opened."),
            // Ours, with nothing to hide.
            (
                "inbox: 01JD: needs a newer Squurl; left in new/",
                "inbox: 01JD: needs a newer Squurl; left in new/"
            ),
            ("not saved: items.update, tags.add", "not saved: items.update, tags.add"),
            ("Left 3 of 4 copies in place, 1/4 gone.", "Left 3 of 4 copies in place, 1/4 gone."),
            (
                "invalid(\"the file changed while it was read\")",
                "invalid(\"the file changed while it was read\")"
            ),
        ]
        for (line, cleaned) in lines {
            #expect(LogLine.clean(line) == cleaned)
        }
    }

    @Test func anAddressIsItsHost() throws {
        #expect(
            LogLine.clean("fetch of https://me:secret@example.com/private?id=1 failed")
                == "fetch of https://example.com failed")
        #expect(LogLine.clean("file://\(Self.home)/a.png") == "file://…")
        let page = "https://example.com/a/private/page?of=me"
        #expect(LogLine.address(URL(string: page)) == "https://example.com")
        #expect(LogLine.address(URL(string: "data:text/html,private")) == "data:")
        #expect(LogLine.address(nil) == "no address")
    }

    /// As macOS and Foundation really word them.
    @Test func anErrorOfTheSystemIsItsNumber() {
        let missing = URL(filePath: "\(Self.home)/Private/Contract.pdf")
        var errors: [any Error] = [
            CocoaError(.fileNoSuchFile, userInfo: [NSFilePathErrorKey: missing.path]),
            NSError(
                domain: NSCocoaErrorDomain, code: 260,
                userInfo: [
                    NSURLErrorKey: missing,
                    NSUnderlyingErrorKey: NSError(
                        domain: NSPOSIXErrorDomain, code: 2,
                        userInfo: [NSFilePathErrorKey: missing.path]),
                ]),
            StoreError.outsideFileRoots("Contract.pdf"),
            StoreError.notALibrary("Contract.pdf"),
        ]
        do { _ = try Data(contentsOf: missing) } catch { errors.append(error) }
        do { try FileManager.default.removeItem(at: missing) } catch { errors.append(error) }
        #expect(errors.count == 6)
        for error in errors {
            for line in [
                LogLine.clean(error), LogLine.clean("core: \(error)"),
                LogLine.clean(error.localizedDescription),
            ] {
                #expect(!line.contains("Contract") && !line.contains("somebody"), "\(line)")
                #expect(!line.contains("Private"), "\(line)")
            }
        }
        #expect(LogLine.clean(errors[1]).hasSuffix("NSCocoaErrorDomain 260, NSPOSIXErrorDomain 2"))
    }
}
