import CoreGraphics
import CryptoKit
import Foundation
import SquurlIngest
import SquurlIntelligence
import SquurlModels
import SquurlStore

/// Which things of a picture, found in which part of it. Its places are kept to a nine-thousandth, so
/// that an address, a board and a command that mean the same are the same.
struct CutOutWish: Hashable, Sendable {
    fileprivate static let steps = 9999.0

    /// x, y, width and height of the part that is looked at; nil for the whole picture.
    let from: [Int]?
    /// The x and y of a point on each thing; nil for everything that is found.
    let at: [[Int]]?

    init(from: API.BoardCrop?, at: [API.PicturePoint]?) {
        func step(_ share: Double) -> Int { Int((min(1, max(0, share)) * Self.steps).rounded()) }
        self.from = from.map { [step($0.x), step($0.y), max(1, step($0.w)), max(1, step($0.h))] }
        self.at = at.map { $0.map { [step($0.x), step($0.y)] } }
    }

    fileprivate init(from: [Int]?, at: [[Int]]?) { (self.from, self.at) = (from, at) }

    /// In shares of the picture.
    var part: CGRect {
        guard let from else { return CGRect(x: 0, y: 0, width: 1, height: 1) }
        let shares = from.map { Double($0) / Self.steps }
        return CGRect(x: shares[0], y: shares[1], width: shares[2], height: shares[3])
            .intersection(CGRect(x: 0, y: 0, width: 1, height: 1))
    }
    var points: [CGPoint]? {
        at?.map { CGPoint(x: Double($0[0]) / Self.steps, y: Double($0[1]) / Self.steps) }
    }

    fileprivate var text: String {
        func digits(_ steps: [Int]) -> String {
            steps.map { step in
                let digits = String(step)
                return String(repeating: "0", count: max(0, 4 - digits.count)) + digits
            }.joined()
        }
        return ([from.map(digits) ?? "0"] + (at ?? []).map(digits)).joined(separator: ".")
    }
}

/// What a picture's address says of a thing that is lifted out of it, as its variant (BRIDGE.md,
/// media): `cutout.<pixels>.<part>.<point>…`, the part as four times four digits or 0 for the whole
/// picture, each point as two times four.
public struct CutOutAsk: Hashable, Sendable {
    let side: Int
    let wish: CutOutWish

    public init?(variant: String) {
        let words = variant.split(separator: ".", omittingEmptySubsequences: false)
        guard words.count >= 3, words[0] == "cutout", let side = Int(words[1]),
            (1...CutOutFiles.sides.max()!).contains(side)
        else { return nil }
        func steps(_ word: Substring, _ count: Int) -> [Int]? {
            guard word.utf8.count == count * 4, word.utf8.allSatisfy({ (48...57).contains($0) })
            else { return nil }
            return (0..<count).map { at in
                let start = word.index(word.startIndex, offsetBy: at * 4)
                return Int(word[start..<word.index(start, offsetBy: 4)]) ?? 0
            }
        }
        let from = steps(words[2], 4)
        let at = words.dropFirst(3).map { steps($0, 2) }
        guard words[2] == "0" || from != nil, !at.contains(where: { $0 == nil }),
            at.count <= API.Limits.subjectsMax
        else { return nil }
        self.side = side
        wish = CutOutWish(from: from, at: at.isEmpty ? nil : at.compactMap(\.self))
    }
}

/// Finds the things in pictures and takes them out, one at a time and each only once: the board that
/// shows one asks for it at several sizes, and again whenever it is opened.
public actor CutOutDesk {
    /// What was found in a part of a picture; `nil` things while there is no picture to look at.
    struct Found: Sendable {
        var state: API.PartColorsState
        var things: [Subject] = []
    }
    /// A cut-out of a whole picture's size, and the part of it that anything is in.
    struct Cut: Sendable {
        let image: CGImage
        let box: CGRect
    }
    private struct Look: Hashable {
        let id: ItemID
        let version: String
        let from: [Int]?
    }

    /// Pictures are cut at this size at most, on the longer side.
    private static let edge = CutOutFiles.sides.max()!
    /// How long somebody waits for the things in a picture.
    private static let patience: Double = 20
    /// What was found last is asked about again at once: by the light, then by the cut.
    private static let kept = 4

    private let store: LibraryStore
    private let locator: MediaLocator
    private let files: CutOutFiles
    private let finder: any SubjectFinding
    private var recent: [(look: Look, things: [Subject])] = []
    private var making: [String: Task<Void, any Error>] = [:]

    init(store: LibraryStore, finder: any SubjectFinding) {
        self.store = store
        self.finder = finder
        locator = MediaLocator(store: store)
        files = CutOutFiles(package: store.package)
    }

    /// The things in the part of the picture that `wish` looks at. Their places are shares of that part.
    func subjects(_ id: ItemID, _ wish: CutOutWish) async throws -> Found {
        guard let target = try await store.ingestTarget(id), target.originalURL != nil else {
            return Found(state: .none)
        }
        let version = try await store.pictureVersions(of: [id])[id]?.ofOriginal ?? ""
        let look = Look(id: id, version: version, from: wish.from)
        if let known = recent.first(where: { $0.look == look }) {
            return Found(state: .ready, things: known.things)
        }
        guard let file = await picture(of: id, target.kind) else {
            let coming = target.state == .pending || target.state == .ready
            return Found(state: coming ? .pending : .none)
        }
        let finder = finder
        let part = wish.part
        do {
            let things = try await Bounded.run(within: Self.patience) {
                let image = try await Self.reading(file, edge: ImageInput.maxEdge)
                guard let part = Self.part(part, of: image) else { return [Subject]() }
                return try await finder.subjects(in: part)
            }
            recent.append((look, things))
            if recent.count > Self.kept { recent.removeFirst() }
            return Found(state: .ready, things: things)
        } catch let failure as AnalysisFailure where failure.kind == .unreadableImage {
            return Found(state: .none)
        }
    }

    /// The file with the things a board shows, made now if it is not there: as large as the picture it
    /// is from, clear where they are not. Nil when they are not found.
    public func picture(_ id: ItemID, _ ask: CutOutAsk) async -> URL? {
        guard let version = try? await store.pictureVersions(of: [id])[id]?.ofOriginal else {
            return nil
        }
        let words = "\(version) \(ask.wish.text)"
        let name = SHA256.hash(data: Data(words.utf8)).prefix(8).map { byte in
            (byte < 16 ? "0" : "") + String(byte, radix: 16)
        }.joined()
        if let there = files.existing(id, name, side: ask.side) { return there }
        let key = "\(id.rawValue) \(name)"
        let task =
            making[key]
            ?? Task { [files] in
                guard let cut = try await self.cut(id, ask.wish) else { return }
                try await Task.detached(priority: .userInitiated) {
                    try files.write(cut.image, id, name)
                }.value
            }
        making[key] = task
        _ = try? await task.value
        making[key] = nil
        return files.existing(id, name, side: ask.side)
    }

    /// The things of a picture, on a clear ground of the picture's own size. Nil without any.
    func cut(_ id: ItemID, _ wish: CutOutWish) async throws -> Cut? {
        let found = try await subjects(id, wish)
        let points = wish.points.map { $0.map { Self.within(wish.part, $0) } }
        let things = found.things.filter { thing in
            points.map { $0.contains { thing.isAt($0) } } ?? true
        }
        guard !things.isEmpty, let kind = try await store.ingestTarget(id)?.kind,
            let file = await picture(of: id, kind)
        else { return nil }
        let part = wish.part
        return try await Task.detached(priority: .userInitiated) {
            let image = try ImageInput.read(file, edge: Self.edge)
            guard let looked = Self.part(part, of: image), let cut = things.cut(from: looked),
                let whole = Self.lay(cut, in: part, of: image)
            else { return nil }
            return Cut(image: whole, box: Self.without(part, things.box))
        }.value
    }

    // MARK: Pictures

    /// The best picture there is of an item that may be opened here. A PDF or a drawing is opened by a
    /// program of its own alone, so theirs are the previews.
    private func picture(of id: ItemID, _ kind: ItemKind) async -> URL? {
        let own: MediaVariant = kind == .video ? .poster : .original
        if let file = await locator.locate(id, own), kind != .file, !MediaProbe.isNamedSVG(file),
            await !MediaProbe.isTooLargeToShow(file),
            (try? await Self.reading(file, edge: 64)) != nil
        {
            return file
        }
        return await locator.locate(id, .thumb1536)
    }

    private static func reading(_ file: URL, edge: Int) async throws -> CGImage {
        try await Task.detached(priority: .userInitiated) {
            try ImageInput.read(file, edge: edge)
        }.value
    }

    /// The pixels of a part, on whole ones.
    private static func pixels(_ part: CGRect, of image: CGImage) -> CGRect {
        let (w, h) = (Double(image.width), Double(image.height))
        let (x, y) = ((part.minX * w).rounded(), (part.minY * h).rounded())
        return CGRect(
            x: x, y: y, width: max(1, (part.maxX * w).rounded() - x),
            height: max(1, (part.maxY * h).rounded() - y))
    }

    private static func part(_ part: CGRect, of image: CGImage) -> CGImage? {
        part == CGRect(x: 0, y: 0, width: 1, height: 1)
            ? image : image.cropping(to: pixels(part, of: image))
    }

    /// `cut` where it was in the picture, with nothing around it.
    private static func lay(_ cut: CGImage, in part: CGRect, of image: CGImage) -> CGImage? {
        guard cut.width != image.width || cut.height != image.height else { return cut }
        guard let space = cut.colorSpace,
            let context = CGContext(
                data: nil, width: image.width, height: image.height, bitsPerComponent: 8,
                bytesPerRow: 0, space: space,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return nil }
        let place = pixels(part, of: image)
        context.interpolationQuality = .none
        context.draw(
            cut,
            in: CGRect(
                x: place.minX, y: Double(image.height) - place.maxY, width: place.width,
                height: place.height))
        return context.makeImage()
    }

    /// From shares of the picture to shares of a part of it, and back.
    static func within(_ part: CGRect, _ point: CGPoint) -> CGPoint {
        CGPoint(x: (point.x - part.minX) / part.width, y: (point.y - part.minY) / part.height)
    }
    static func without(_ part: CGRect, _ point: CGPoint) -> CGPoint {
        CGPoint(x: part.minX + point.x * part.width, y: part.minY + point.y * part.height)
    }
    static func without(_ part: CGRect, _ box: CGRect) -> CGRect {
        CGRect(
            x: part.minX + box.minX * part.width, y: part.minY + box.minY * part.height,
            width: box.width * part.width, height: box.height * part.height)
    }
}

enum CutOutHandlers {
    static func subjects(_ call: Call, _ params: API.ItemsSubjectsParams) async throws
        -> API.ItemsSubjectsResult
    {
        try check(params.crop, "items.subjects")
        let wish = CutOutWish(from: params.crop, at: nil)
        let found = try await call.core.cutouts.subjects(params.id, wish)
        return API.ItemsSubjectsResult(
            state: found.state,
            subjects: found.things.prefix(API.Limits.subjectsMax).map { thing in
                let at = CutOutDesk.without(wish.part, thing.at)
                return API.PictureSubject(
                    at: API.PicturePoint(x: tidy(at.x), y: tidy(at.y)),
                    crop: crop(CutOutDesk.without(wish.part, thing.box)),
                    outline: outline(thing.outline, in: wish.part))
            })
    }

    static func cutout(_ call: Call, _ params: API.ItemsCutoutParams) async throws
        -> API.ItemsCutoutResult
    {
        if RecordedReads.kinds.contains(call.caller.kind) {
            try await call.store.checkReadBatch(call.context)
        }
        let (made, file) = try await call.core.cutout(params)
        let withPath = call.caller.kind == .agent || call.caller.kind == .cli
        if !withPath {
            call.core.pictures.remove(file)
        } else if !call.core.pictures.keep(file) {
            throw CoreError(.internal, "the library is closing", retryable: true)
        }
        var answer = made
        answer.path = withPath ? file.path(percentEncoded: false) : nil
        return answer
    }

    fileprivate static func check(_ crop: API.BoardCrop?, _ command: String) throws {
        if let crop, !crop.isInPicture {
            throw BoardOps.invalid("$.params.crop", "a crop ends inside the picture", command)
        }
    }

    /// Finer than a pixel of any picture, and short to write.
    private static func tidy(_ share: Double) -> Double {
        (min(1, max(0, share)) * 1e5).rounded() / 1e5
    }

    fileprivate static func crop(_ box: CGRect) -> API.BoardCrop {
        let (x, y) = (min(0.999, tidy(box.minX)), min(0.999, tidy(box.minY)))
        return API.BoardCrop(
            x: x, y: y, w: max(0.001, tidy(min(1, box.maxX) - x)),
            h: max(0.001, tidy(min(1, box.maxY) - y)))
    }

    private static func outline(_ rings: [[CGPoint]], in part: CGRect) -> String {
        var path = ""
        for ring in rings {
            var piece = ""
            for (at, point) in ring.enumerated() {
                let there = CutOutDesk.without(part, point)
                let (x, y) = ((there.x * 1e4).rounded() / 10, (there.y * 1e4).rounded() / 10)
                piece += "\(at == 0 ? "M" : "L")\(short(x)) \(short(y))"
            }
            // The longest come first, so what is left out is the smallest holes.
            guard path.utf8.count + piece.utf8.count < API.Limits.subjectOutlineMax else { break }
            path += piece + "Z"
        }
        return path
    }

    private static func short(_ value: Double) -> String {
        value == value.rounded() ? String(Int(value)) : String(value)
    }
}

extension Core {
    /// The things of a picture as a PNG no larger than they need, in a file of the library's own. The
    /// caller owns the file: `pictures.keep` or `remove`.
    func cutout(_ params: API.ItemsCutoutParams) async throws -> (API.ItemsCutoutResult, URL) {
        try CutOutHandlers.check(params.crop, "items.cutout")
        guard try await store.ingestTarget(params.id) != nil else {
            throw CoreError.notFound("item", params.id.rawValue)
        }
        let wish = CutOutWish(from: params.crop, at: params.at)
        guard let cut = try await cutouts.cut(params.id, wish) else {
            throw CoreError(
                .conflict, "nothing in this picture stands out",
                details: ["reason": .string("no_subject")])
        }
        let whole = CGRect(x: 0, y: 0, width: cut.image.width, height: cut.image.height)
        let place = CGRect(
            x: cut.box.minX * whole.width, y: cut.box.minY * whole.height,
            width: cut.box.width * whole.width, height: cut.box.height * whole.height
        ).integral.intersection(whole)
        let file = try pictures.place()
        do {
            let bytes = try await Task.detached(priority: .userInitiated) {
                guard let thing = cut.image.cropping(to: place) else {
                    throw CoreError(.internal, "the cut-out could not be made")
                }
                let png = try CutOutFiles.png(thing)
                try png.write(to: file)
                return png.count
            }.value
            guard pictures.isOpen else { throw CancellationError() }
            let shown = CGRect(
                x: place.minX / whole.width, y: place.minY / whole.height,
                width: place.width / whole.width, height: place.height / whole.height)
            return (
                API.ItemsCutoutResult(
                    width: Int(place.width), height: Int(place.height), bytes: bytes,
                    crop: CutOutHandlers.crop(shown)), file
            )
        } catch {
            pictures.remove(file)
            throw error
        }
    }

    /// `items.cutout` for the app's own hands, which copy it or let it be dragged out.
    public func cutoutForApp(_ params: API.ItemsCutoutParams) async throws(BoardPictureError)
        -> (made: API.ItemsCutoutResult, file: URL)
    {
        do { return try await cutout(params) } catch {
            throw BoardPictureError(error: apiError(error, command: "items.cutout"))
        }
    }
}
