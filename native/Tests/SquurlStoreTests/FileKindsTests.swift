import Foundation
import SquurlModels
import Testing
import UniformTypeIdentifiers

@testable import SquurlStore

/// Which files are opened from Squurl, and what a file from elsewhere is called. The bytes here are
/// the beginnings of files and nothing more.
@Suite struct FileKindsTests {
    static let png = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
    static let jpeg = Data([0xFF, 0xD8, 0xFF, 0xE0])
    static let zip = Data([0x50, 0x4B, 3, 4])
    static let words = Data("only words".utf8)

    static func film(_ brand: String) -> Data {
        var data = Data([0, 0, 0, 0x10])
        data.append(contentsOf: Array("ftyp\(brand)".utf8))
        data.append(contentsOf: [0, 0, 0, 0])
        return data
    }

    static func at(_ place: Int, _ word: String, in length: Int = 600) -> Data {
        var data = Data(count: length)
        data.replaceSubrange(place..<(place + word.utf8.count), with: Data(word.utf8))
        return data
    }

    /// An ending and the beginning of a file.
    struct Case: CustomTestStringConvertible, Sendable {
        let ending: String
        let bytes: Data
        init(_ ending: String, _ bytes: Data) { (self.ending, self.bytes) = (ending, bytes) }
        init(_ ending: String, _ bytes: [UInt8]) { self.init(ending, Data(bytes)) }
        init(_ ending: String, _ words: String) { self.init(ending, Data(words.utf8)) }
        var testDescription: String { "\(ending) \(Array(bytes.prefix(12)))" }
    }

    static let opened: [Case] = [
        Case("png", png),
        Case("PNG", png),
        Case("jpg", jpeg),
        Case("jpeg", jpeg),
        Case("gif", "GIF89a"),
        Case("webp", "RIFF1234WEBP"),
        Case("heic", film("heic")),
        Case("avif", film("avif")),
        Case("tif", [0x49, 0x49, 0x2A, 0]),
        Case("dng", [0x4D, 0x4D, 0, 0x2A]),
        Case("cr3", film("crx ")),
        Case("psd", "8BPS"),
        Case("psb", "8BPS"),
        Case("svg", "\u{FEFF}\n<svg/>"),
        Case("svgz", [0x1F, 0x8B]),
        Case("ai", "%PDF-1.5"),
        Case("ai", "%!PS-Adobe"),
        Case("eps", [0xC5, 0xD0, 0xD3, 0xC6]),
        Case("pdf", "%PDF-1.4"),
        Case("pdf", "\n\n%PDF-1.4"),
        Case("mp4", film("isom")),
        Case("mov", film("qt  ")),
        Case("mov", "1234wide"),
        Case("m4v", film("M4V ")),
        Case("mkv", [0x1A, 0x45, 0xDF, 0xA3]),
        Case("webm", [0x1A, 0x45, 0xDF, 0xA3]),
        Case("avi", "RIFF1234AVI "),
        Case("mp3", "ID3"),
        Case("m4a", film("M4A ")),
        Case("wav", "RIFF1234WAVE"),
        Case("ogg", "OggS theora"),
        Case("aiff", "FORM1234AIFF"),
        Case("ttf", [0, 1, 0, 0]),
        Case("otf", "OTTO"),
        Case("woff2", "wOF2"),
        Case("sketch", zip),
        Case("fig", zip),
        Case("fig", "fig-kiwi"),
        Case("afdesign", [0, 0xFF, 0x4B, 0x41]),
        Case("indd", [0x06, 0x06, 0xED, 0xF5, 0xD8, 0x1D, 0x46, 0xE5]),
        Case("blend", "BLENDER-v400"),
        Case("key", zip),
        Case("procreate", zip),
        // A picture under another picture's name, as pages save them.
        Case("png", jpeg),
        Case("jpg", "RIFF1234WEBP"),
        Case("ttf", "OTTO"),
    ]

    @Test(arguments: opened) func isOpened(_ file: Case) {
        #expect(FileKinds.opens(ending: file.ending, FileBytes(file.bytes)))
        #expect(FileKinds.mayOpen(ending: file.ending))
    }

    /// Whatever they hold, a picture included: macOS goes by the ending.
    @Test(arguments: [
        "", "command", "tool", "terminal", "sh", "py", "js", "app", "jar", "scpt", "workflow",
        "shortcut", "pkg", "dmg", "iso", "mobileconfig", "fileloc", "inetloc", "webloc", "url",
        "html", "webarchive", "zip", "gz", "tar", "txt", "md", "json", "m3u8", "docm", "ps", "nib",
        "xyz", "png ", "png\u{200B}", "c4d",
    ])
    func isNotOpened(_ ending: String) {
        let beginnings: [Data] = [
            Self.png, Self.words, Self.zip, Data("%PDF-1.4".utf8), Data("<svg/>".utf8), Data(),
        ]
        for bytes in beginnings {
            #expect(!FileKinds.opens(ending: ending, FileBytes(bytes)), "\(ending)")
        }
        #expect(!FileKinds.mayOpen(ending: ending))
    }

    static let disagreeing: [Case] = [
        Case("png", words),
        Case("png", Data()),
        Case("jpg", "%PDF-1.4"),
        Case("pdf", png),
        Case("svg", png),
        Case("mp4", words),
        Case("mov", "#EXTM3U"),
        Case("mp4", png),
        Case("ttf", png),
        Case("sketch", png),
        Case("mp3", words),
        Case("ai", png),
        Case("blend", zip),
        Case("psd", "#!"),
        Case("ogg", png),
    ]

    @Test(arguments: disagreeing) func isNotOpenedWhereBytesAndEndingDisagree(_ file: Case) {
        #expect(!FileKinds.opens(ending: file.ending, FileBytes(file.bytes)))
    }

    /// So that a line added to the list cannot let one in by mistake.
    @Test func noOpenedEndingIsAProgramToMacOS() {
        let never: [UTType] = [
            .executable, .script, .diskImage, .internetLocation, .application, .aliasFile, .html,
            .package, .bundle, .folder,
        ]
        #expect(FileKinds.openedEndings.count > 90)
        for ending in FileKinds.openedEndings {
            #expect(
                !FileKinds.isProgram(ending: ending, mime: nil, FileBytes(Self.words)), "\(ending)")
            let type = UTType(filenameExtension: ending)
            #expect(!never.contains { type?.conforms(to: $0) == true }, "\(ending)")
        }
    }

    /// They are kept as they are called, and that is all: nothing says that they are what they are
    /// called.
    @Test func whatNoBytesTellIsNeitherOpenedNorAProgram() {
        for ending in FileKinds.unsigned {
            let bytes = FileBytes(Self.words)
            #expect(!FileKinds.opens(ending: ending, bytes), "\(ending)")
            #expect(!FileKinds.isProgram(ending: ending, mime: nil, bytes), "\(ending)")
            let type = UTType(filenameExtension: ending)
            #expect(
                ![UTType.executable, .script, .diskImage, .internetLocation, .application]
                    .contains { type?.conforms(to: $0) == true }, "\(ending)")
        }
    }

    // MARK: From elsewhere

    @Test func theEndingIsWhatTheBytesBearOut() {
        func check(_ said: [String], _ bytes: Data, _ ending: String) {
            #expect(
                FileKinds.ending(said: said, FileBytes(bytes)) == ending,
                "\(said) \(Array(bytes.prefix(12)))")
        }
        check(["png"], Self.png, "png")
        check(["jpeg"], Self.jpeg, "jpeg")
        check(["png"], Self.jpeg, "jpg")
        check(["", "mkv"], Data([0x1A, 0x45, 0xDF, 0xA3]), "mkv")
        check(["terminal"], Self.png, "png")
        check(["", "txt"], Self.words, "txt")
        check(["html"], Self.words, "")
        check(["", ""], Self.words, "")
        check(["png"], Self.words, "")
        check(["pdf"], Data("%PDF-1.4".utf8), "pdf")
        check([], Self.film("isom"), "mp4")
        check(["", "zip"], Self.zip, "zip")
        check([], Self.zip, "zip")
        check(["svg"], Data("<svg/>".utf8), "svg")
        check(["heic"], Self.film("heic"), "heic")
        check([], Self.film("avif"), "avif")
        check(["dng"], Data([0x49, 0x49, 0x2A, 0]), "dng")
        check(["PNG"], Self.png, "png")
        // No bytes tell these, and their owner opens them from Finder. What the bytes do tell wins.
        check(["", "c4d"], Self.words, "c4d")
        check(["GLTF"], Data("{}".utf8), "gltf")
        check(["", "lottie"], Self.zip, "lottie")
        check(["obj"], Self.png, "png")
    }

    @Test func programsAreKnownByNameAndType() {
        func check(_ ending: String, _ mime: String?) {
            #expect(
                FileKinds.isProgram(ending: ending, mime: mime, FileBytes(Self.words)),
                "\(ending) \(mime ?? "")")
            // A picture is one, whatever it is called ("linear.app").
            #expect(!FileKinds.isProgram(ending: ending, mime: mime, FileBytes(Self.png)))
        }
        for ending in ["command", "TERMINAL", "dmg", "pkg", "fileloc"] { check(ending, nil) }
        check("", "application/x-apple-diskimage")
        check("", "text/javascript")
        check("", "application/x-apple-aspen-config")
        check("png", "application/java-archive")
    }

    static let programs: [Case] = [
        Case("", [0xCF, 0xFA, 0xED, 0xFE]),
        Case("", [0xCA, 0xFE, 0xBA, 0xBE]),
        Case("", [0x7F, 0x45, 0x4C, 0x46]),
        Case("", "#!"),
        Case("", "xar!"),
        Case("", "MZ\0\0"),
        Case("", at(88, "koly")),
    ]

    @Test(arguments: programs) func programsAreKnownByTheirBytes(_ file: Case) {
        #expect(FileKinds.isProgram(ending: "", mime: nil, FileBytes(file.bytes)))
    }

    @Test func theseAreNoPrograms() {
        func check(_ ending: String, _ mime: String?, _ bytes: Data) {
            #expect(!FileKinds.isProgram(ending: ending, mime: mime, FileBytes(bytes)), "\(ending)")
        }
        check("txt", "text/plain", Self.words)
        check("zip", "application/zip", Self.zip)
        check("", nil, Data())
        check("html", "text/html", Data("<p>".utf8))
        check("txt", nil, Data("MZ is a word".utf8))
        check("sketch", "application/octet-stream", Self.zip)
    }

    // MARK: The note

    @Test func macOSReadsTheNote() throws {
        let dir = try TempDir()
        let file = dir.url.appending(path: "a.png")
        try Self.png.write(to: file)
        #expect(!FromElsewhere.isNoted(file.path))
        FromElsewhere.note(file.path)
        #expect(FromElsewhere.isNoted(file.path))
        let read = try URL(filePath: file.path).resourceValues(forKeys: [.quarantinePropertiesKey])
        #expect(read.quarantineProperties?["LSQuarantineAgentName"] as? String == "Squurl")
    }

    @Test func aNoteThatIsThereStaysAndACopyOfBytesTakesIt() throws {
        let dir = try TempDir()
        let (file, copy) = (dir.url.appending(path: "a.png"), dir.url.appending(path: "b.png"))
        try Self.png.write(to: file)
        try Self.png.write(to: copy)
        let own = Array("0083;5f000000;Browser;".utf8)
        #expect(setxattr(file.path, FromElsewhere.attribute, own, own.count, 0, 0) == 0)
        FromElsewhere.note(file.path)
        let handle = try FileHandle(forReadingFrom: file)
        FromElsewhere.copy(from: handle.fileDescriptor, to: copy.path)
        var read = [UInt8](repeating: 0, count: 100)
        let count = getxattr(copy.path, FromElsewhere.attribute, &read, read.count, 0, 0)
        #expect(Array(read.prefix(max(count, 0))) == own)
    }

    /// Of the file itself, never of what a link names.
    @Test func bytesAreReadFromAFileAlone() throws {
        let dir = try TempDir()
        let (file, link) = (dir.url.appending(path: "a.png"), dir.url.appending(path: "b.png"))
        try Self.png.write(to: file)
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: file)
        #expect(FileBytes(path: file.path) != nil)
        #expect(FileBytes(path: link.path) == nil)
        #expect(FileBytes(path: dir.url.path) == nil)
        #expect(FileBytes(path: dir.url.appending(path: "none").path) == nil)
    }
}
