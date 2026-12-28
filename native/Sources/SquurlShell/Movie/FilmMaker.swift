import AVFoundation
import CoreImage
import CoreVideo
import Metal
import SquurlCore

/// Makes the file of a movie, leg after leg, from the pieces it is given meanwhile. It runs beside the
/// page that draws them and never on the app's own thread. A piece is there from a little before the
/// first frame it is seen in to the last.
actor FilmMaker {
    /// The memory that pieces made ahead may take, in bytes.
    private static let ahead = 96 << 20
    /// How often it is said how far it is, in frames.
    private static let steps = 30

    struct Made: Sendable {
        var bytes: Int
        /// Items that could not be played after all: they stand as their picture.
        var stands: [String]
    }

    private let film: Film
    private let playing: [String: URL]
    private let projector: FilmProjector
    private var pieces: [Int: any MTLTexture] = [:]
    /// So many were given, the first of them all first.
    private var given = 0
    /// The frame that is being made; nil once it has ended, well or not.
    private var now: Int? = 0
    private var waiting: [CheckedContinuation<Void, Never>] = []

    /// What plays now, by item and the frame it began at.
    private var reels: [Film.Run: Reel] = [:]
    private var stands: Set<String> = []
    private final class Reel {
        let frames: any FilmReel
        var picture: (any MTLTexture)?
        /// The frame of the movie `picture` is of.
        var at = -1

        init(_ frames: any FilmReel) { self.frames = frames }
    }

    init(film: Film, playing: [String: URL]) throws {
        self.film = film
        self.playing = playing
        projector = try FilmProjector(width: film.w, height: film.h)
    }

    // MARK: Pieces

    func give(_ image: CGImage) throws {
        let piece = film.pieces[given]
        pieces[given] = try autoreleasepool {
            try projector.texture(of: image, width: piece.width, height: piece.height)
        }
        given += 1
        wake()
    }

    /// Waits until there is room for the next piece, or need of it. False when none is wanted any more.
    func room(for piece: Film.Piece) async -> Bool {
        while let now, piece.frames[0] > now, held > Self.ahead { await change() }
        return now != nil
    }
    private var held: Int { pieces.values.reduce(0) { $0 + $1.allocatedSize } }

    private func change() async { await withCheckedContinuation { waiting.append($0) } }
    private func wake() {
        let all = waiting
        waiting = []
        for one in all { one.resume() }
    }

    // MARK: Making

    func make(_ file: URL, done: @escaping @Sendable (Double) -> Void) async throws -> Made {
        defer {
            now = nil
            wake()
        }
        return try await withTaskCancellationHandler {
            let writer = try FilmWriter(file, width: film.w, height: film.h, rate: film.rate)
            do {
                try await make(with: writer, done: done)
                try await writer.finish()
            } catch {
                writer.cancel()
                throw error
            }
            let bytes = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
            return Made(bytes: bytes, stands: stands.sorted())
        } onCancel: {
            Task { await self.wake() }
        }
    }

    private func make(with writer: FilmWriter, done: @Sendable (Double) -> Void) async throws {
        var at = 0
        /// So many are needed by now.
        var due = 0
        for leg in film.legs {
            let runs = Set(leg.layers.all.flatMap(\.players).map(\.run))
            reels = reels.filter { runs.contains($0.key) }
            for frame in 0..<leg.frames {
                now = at
                while due < film.pieces.count, film.pieces[due].frames[0] <= at { due += 1 }
                if given < due { wake() }
                while given < due {
                    try Task.checkCancellation()
                    await change()
                }
                try Task.checkCancellation()
                if leg.isStill, runs.isEmpty, frame > 0 {
                    try await writer.again(at: at)
                } else {
                    let look = leg.look(frame)
                    let buffer = try writer.buffer()
                    var (under, over): (FilmProjector.Layer?, FilmProjector.Layer?)
                    if look.closed < 1, let below = leg.layers.under {
                        under = try await layer(below, at)
                    }
                    if look.over >= 0 { over = try await layer(leg.layers.over[look.over], at) }
                    try await projector.draw(look, under: under, over: over, into: buffer)
                    try await writer.add(buffer, at: at)
                }
                let left = pieces.keys.filter { film.pieces[$0].frames[1] <= at }
                for piece in left { pieces[piece] = nil }
                if !left.isEmpty { wake() }
                at += 1
                if at % Self.steps == 0 { done(Double(at) / Double(film.rate)) }
            }
        }
    }

    private func layer(_ layer: Film.Layer, _ at: Int) async throws -> FilmProjector.Layer {
        var drawn = FilmProjector.Layer(
            ground: layer.ground, stills: layer.pieces.compactMap { still($0, at) }, playing: [])
        for player in layer.players {
            guard let picture = try await picture(of: player, at) else { continue }
            drawn.playing.append(
                FilmProjector.Playing(
                    texture: picture, box: player.box.rect, part: player.crop.rect,
                    corners: player.corners, over: player.over.flatMap { still($0, at) }))
        }
        return drawn
    }

    /// A piece as soon as it is to be seen, and not when it happens to be made.
    private func still(_ number: Int, _ at: Int) -> FilmProjector.Still? {
        let piece = film.pieces[number]
        guard piece.frames[0] <= at, let texture = pieces[number] else { return nil }
        return FilmProjector.Still(texture: texture, box: piece.box)
    }

    /// What it shows at that frame of the movie; nil for what cannot be played.
    private func picture(of player: Film.Player, _ at: Int) async throws -> (any MTLTexture)? {
        guard !stands.contains(player.item), let file = playing[player.item] else { return nil }
        do {
            let reel: Reel
            if let open = reels[player.run] {
                reel = open
            } else {
                reel = Reel(try await FilmReels.open(file))
                reels[player.run] = reel
            }
            guard reel.at != at else { return reel.picture }
            let seconds = Double(at - player.begins) / Double(film.rate)
            try autoreleasepool {
                guard let image = try reel.frames.frame(at: seconds) else { return }
                reel.picture = try projector.texture(
                    of: image, across: player.across, reusing: reel.picture)
            }
            reel.at = at
            return reel.picture
        } catch let error as CancellationError {
            throw error
        } catch {
            stands.insert(player.item)
            return nil
        }
    }
}
