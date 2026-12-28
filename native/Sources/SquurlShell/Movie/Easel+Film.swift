import CoreGraphics
import Foundation
import SquurlCore
import SquurlModels

/// A board as a movie (BRIDGE.md, "A board's movie"): the page says what is seen at every moment and
/// lays out one still piece of it after another; `FilmMaker` puts them together meanwhile.
extension Easel {
    /// `playing`: the files of the items that play.
    func film(
        _ sheet: BoardSheet, playing: [String: URL], to file: URL,
        drawn: @escaping @Sendable (MovieDrawn) -> Void
    ) async throws -> DrawnMovie {
        try await open()
        let board = String(decoding: try APICoders.encoder().encode(sheet), as: UTF8.self)
        let laid = try JSONDecoder().decode(
            Film?.self,
            from: try await ask(
                Self.whenLoaded + "return (await window.squurlPicture).filmOf(board);",
                ["board": board]))
        guard let film = laid else { throw BoardArtistError.nothing }
        guard film.seconds <= Double(API.Limits.boardMovieSecondsMax) else {
            throw BoardArtistError.tooLong(film.seconds)
        }
        let maker = try FilmMaker(film: film, playing: playing)
        let making = begin {
            try await maker.make(file) { seconds in
                drawn(MovieDrawn(done: seconds, of: film.seconds))
                Task { @MainActor in self.wentOn = .now }
            }
        }
        do {
            for (at, piece) in film.pieces.enumerated() {
                // It has ended early: why is told below.
                guard await maker.room(for: piece) else { break }
                wentOn = .now
                _ = try await ask("return (await window.squurlPicture).layPiece(at);", ["at": at])
                let image = try await photograph(piece, ratio: film.ratio)
                try await maker.give(image)
            }
        } catch {
            stopWriting()
            throw error
        }
        let made = try await end(of: making)
        return DrawnMovie(
            width: film.w, height: film.h, seconds: film.seconds, bytes: made.bytes,
            stands: made.stands.compactMap { ItemID($0) })
    }

    /// The top left of the page, one pixel for each of its own.
    private func photograph(_ piece: Film.Piece, ratio: Double) async throws -> CGImage {
        // Whole points, on a screen of any kind (`parts`).
        func whole(_ side: Int) -> Double { (Double(side) / 64).rounded(.up) * 64 }
        let page = CGRect(x: 0, y: 0, width: whole(piece.width), height: whole(piece.height))
        if webView.frame.size != page.size { webView.setFrameSize(page.size) }
        let image = try await snapshot(page, width: page.width / ratio)
        guard Double(image.width) == page.width, Double(image.height) == page.height else {
            throw BoardArtistError.failed("drawn at \(image.width) by \(image.height)")
        }
        return image
    }
}
