import AVFoundation
import Foundation
import SquurlModels
import SquurlTestKit
import Testing
import UniformTypeIdentifiers

@testable import SquurlIngest
@testable import SquurlStore

/// What the window takes, held to what the library then has of it: a file that is added shows, and
/// one that is refused would have been a plain card.
@Suite struct GivenFileTests {
    let scratch: Scratch

    init() throws { scratch = try Scratch() }

    private static let zip = Data([0x50, 0x4B, 3, 4]) + Data(count: 60)

    private func put(_ name: String, _ bytes: Data) throws -> URL {
        let file = scratch.file(name)
        try bytes.write(to: file)
        return file
    }

    private func picture(_ name: String, _ type: UTType, seed: Int) throws -> URL {
        try Fixtures.write(
            Fixtures.image(width: 90, height: 60, seed: seed), to: scratch.file(name), type: type)
    }

    /// Every kind this Mac can write is one that the window takes and the library has a picture of,
    /// under its own name, under none and under a wrong one.
    @Test func picturesAndPDFsAreTakenAndHaveAPicture() async throws {
        let psd = try #require(UTType("com.adobe.photoshop-image"))
        let jp2 = try #require(UTType("public.jpeg-2000"))
        var files = [
            try picture("a.png", .png, seed: 1), try picture("a.jpg", .jpeg, seed: 2),
            try picture("a.tiff", .tiff, seed: 3), try picture("A.TIF", .tiff, seed: 4),
            try picture("a.bmp", .bmp, seed: 5), try picture("a.psd", psd, seed: 6),
            try picture("a.jp2", jp2, seed: 7), try picture("no ending", .png, seed: 8),
            try picture("a.txt", .png, seed: 9), try picture("a.docx", .tiff, seed: 10),
            try picture("a picture.pdf", .png, seed: 11),
            try picture("A PHOTO.PDF", .jpeg, seed: 12),
            try Fixtures.webp(to: scratch.file("a.webp")),
            try Fixtures.animatedGIF(to: scratch.file("a.gif")),
            try Fixtures.pdf(to: scratch.file("a.pdf")),
            try Fixtures.pdf(to: scratch.file("a PDF"), width: 310),
            try Fixtures.pdf(to: scratch.file("a.ai"), width: 320),
            try Fixtures.pdf(to: scratch.file("pdf.png"), width: 330),
            try await Fixtures.video(to: scratch.file("a.mp4")),
            try await Fixtures.video(to: scratch.file("a.mov"), width: 200, fileType: .mov),
        ]
        files.append(try await Fixtures.video(to: scratch.file("a.m4v"), width: 240))
        for file in files {
            #expect(GivenFile.look(at: file) == .shown, "\(file.lastPathComponent)")
        }
        for (file, isPictured) in try await pictured(files) {
            #expect(isPictured, "\(file) has no picture in the library")
        }
    }

    /// What the window refuses has no picture in the library either, for whoever does add it.
    @Test func whatHasNoPictureIsRefused() async throws {
        let files = [
            try put("Fonts.zip", Self.zip), try put("Letter.docx", Self.zip + Data([1])),
            try put("Archive.png", Self.zip + Data([2])), try put("archive", Self.zip + Data([3])),
            try put("notes.txt", Data("words".utf8)), try put("page.html", Data("<p>x".utf8)),
            try put("drawing.png", Data("<svg xmlns=\"http://www.w3.org/2000/svg\"/>".utf8)),
            try put("words.pdf", Data("no PDF".utf8)), try put("empty.png", Data()),
            // TypeScript, whose ending is a video's too.
            try put("index.ts", Data("export const a = 1;\n".utf8)),
            try put("words.mkv", Data("no video".utf8)),
        ]
        for file in files {
            #expect(GivenFile.look(at: file) == .other, "\(file.lastPathComponent)")
        }
        for (file, isPictured) in try await pictured(files) {
            #expect(!isPictured, "\(file) has a picture in the library")
        }
    }

    /// Nothing here reads each of these. The web view draws one and may play the other, and a card
    /// says so when it cannot; a PDF with a password is kept whole.
    @Test func whatOnlyTheWebViewShowsIsTaken() throws {
        let svg = Data("\n<?xml version=\"1.0\"?><svg xmlns=\"http://www.w3.org/2000/svg\"/>".utf8)
        #expect(GivenFile.look(at: try put("a.svg", svg)) == .shown)
        #expect(GivenFile.look(at: try put("b.svg", Data([0xEF, 0xBB, 0xBF]) + svg)) == .shown)
        #expect(GivenFile.look(at: try put("c.svg", Self.zip)) == .other)
        #expect(GivenFile.look(at: try put("d.svgz", Data([0x1F, 0x8B, 8, 0]))) == .other)
        let matroska = Data([0x1A, 0x45, 0xDF, 0xA3, 0x01, 0, 0, 0, 0, 0, 0, 0x1F])
        for name in ["a.webm", "a.MKV"] {
            #expect(GivenFile.look(at: try put(name, matroska)) == .shown)
        }
        #expect(GivenFile.look(at: try put("locked.pdf", Data("%PDF-1.7 ...".utf8))) == .shown)
    }

    @Test func aCollectionSavedAsAFileIsKnown() throws {
        let head = Self.zip.prefix(26) + Data([11, 0, 0, 0]) + Data("squurl.json".utf8)
        for name in ["Smart ring.SQUURL", "Smart ring.squurl.zip", "attachment", "ring.png"] {
            #expect(GivenFile.look(at: try put(name, head)) == .collection)
        }
        #expect(GivenFile.look(at: try put("Empty.squurl", Data())) == .collection)
        #expect(GivenFile.look(at: try put("short.zip", head.dropLast())) == .other)
    }

    /// A folder is one whatever it is called; an app, which is a folder too, and a pipe are no files. One that cannot be read goes by its name, and the
    /// add says what is wrong with it.
    @Test func whatCannotBeReadGoesByItsName() async throws {
        let folder = scratch.file("Pictures.png")
        let app = scratch.file("Some.app")
        for place in [folder, app] {
            try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
        }
        let pipe = scratch.file("pipe.png")
        #expect(mkfifo(pipe.path, 0o600) == 0)
        let gone = ["gone.PNG", "gone.pdf", "gone.dng", "gone.mkv", "gone.svg", "gone.ai"]
        let files = [folder, app, pipe] + (gone + ["gone.zip", "gone"]).map(scratch.file)
        let expected: [GivenFile] =
            [.folder, .other, .other] + gone.map { _ in .shown } + [.other, .other]
        #expect(await GivenFile.look(at: files, within: .seconds(300)) == expected)
        #expect(await GivenFile.look(at: [scratch.file("x.squurl")]) == [.collection])
    }

    @Test func manyAreLookedAtInTheirOrderAndLateOnesGoByName() async throws {
        let picture = try picture("really.zip", .png, seed: 1)
        let archive = try put("not really.png", Self.zip)
        let files = (0..<101).map { $0.isMultiple(of: 3) ? picture : archive }
        let expected = files.map { $0 == picture ? GivenFile.shown : .other }
        #expect(await GivenFile.look(at: files, within: .seconds(300)) == expected)
        let byName = files.map { $0 == picture ? GivenFile.other : .shown }
        #expect(await GivenFile.look(at: files, within: .zero) == byName)
        // A picture that is dropped without an ending is one all the same.
        let bare = [try self.picture("bare", .png, seed: 2), scratch.file("a.zqzq")]
        #expect(await GivenFile.look(at: bare, within: .zero) == [.shown, .shown])
        #expect(await GivenFile.look(at: []) == [])
    }

    /// What the open panel offers: nothing there is a surprise.
    @Test func theTypesOfferedAreTheOnesTaken() throws {
        func isOffered(_ ext: String) throws -> Bool {
            let type = try #require(UTType(filenameExtension: ext))
            return GivenFile.types.contains { type.conforms(to: $0) }
        }
        for ext in [
            "png", "jpg", "gif", "webp", "heic", "heif", "avif", "tif", "bmp", "psd", "dng", "cr3",
            "nef", "jxl", "svg", "pdf", "ai", "mp4", "mov", "m4v", "webm", "mkv", "avi",
        ] {
            #expect(try isOffered(ext), "\(ext)")
        }
        for ext in ["zip", "docx", "txt", "html", "app", "mp3", "m4a", "squurl", "eps", "ttf"] {
            #expect(try !isOffered(ext), "\(ext)")
        }
    }

    /// Adds each to a library and answers whether a picture was made of it.
    private func pictured(_ files: [URL]) async throws -> [(file: String, isPictured: Bool)] {
        let h = try Harness()
        defer { Task { await h.finish() } }
        var added: [(String, ItemID)] = []
        for file in files {
            added.append((file.lastPathComponent, try await h.worker.add(file: file).itemID))
        }
        #expect(Set(added.map(\.1)).count == files.count, "two of the files are the same")
        try await h.worker.start()
        #expect(await h.worker.waitUntilIdle())
        var found: [(file: String, isPictured: Bool)] = []
        for (name, id) in added {
            let target = try await h.store.ingestTarget(id)
            found.append((name, target?.state == .ready))
        }
        return found
    }
}
