import CoreGraphics

/// A board's movie as the page lays it out (`packages/app/src/boards/film.ts`): the still pieces it is
/// made of, what plays, and where the camera is at each of its frames.
struct Film: Decodable, Sendable {
    /// A picture of part of the board, which lies at `x` and `y` in it at `zoom`.
    struct Piece: Decodable, Sendable {
        var width: Int
        var height: Int
        var zoom: Double
        var x: Double
        var y: Double
        /// On nothing: it lies over something that plays.
        var clear: Bool
        /// The first and the last frame of the movie it is seen in.
        var frames: [Int]
    }
    struct Box: Decodable, Sendable {
        var x: Double
        var y: Double
        var w: Double
        var h: Double
        var rect: CGRect { CGRect(x: x, y: y, width: w, height: h) }
    }
    /// An item that plays, in its place.
    struct Player: Decodable, Sendable {
        var item: String
        var box: Box
        /// The part of its picture that fills the box, in shares of it.
        var crop: Box
        /// The top left, then clockwise.
        var corners: [Double]
        /// The frame of the movie it began at.
        var begins: Int
        /// How wide its whole picture is where it is seen from nearest, in pixels.
        var across: Double
        var over: Int?

        var run: Run { Run(item: item, begins: begins) }
    }
    /// Once from when it came into sight to when it left it, wherever it is seen meanwhile.
    struct Run: Hashable, Sendable {
        var item: String
        var begins: Int
    }
    struct Layer: Decodable, Sendable {
        /// The color it stands on: red, green and blue in sRGB, up to 255.
        var ground: [Double]
        var pieces: [Int]
        var players: [Player]
    }
    struct Layers: Decodable, Sendable {
        var under: Layer?
        var over: [Layer]
        var all: [Layer] { (under.map { [$0] } ?? []) + over }
    }
    struct Leg: Decodable, Sendable {
        var frames: Int
        /// `zoom`, `x` and `y` of each frame, or of one where nothing moves.
        var views: [Double]
        /// Which of `layers.over` is seen, -1 for none, and how far it is closed.
        var over: [Int]
        var closed: [Double]
        var layers: Layers

        var isStill: Bool { over.count < frames }

        func look(_ frame: Int) -> FilmLook {
            let at = min(frame, over.count - 1)
            return FilmLook(
                zoom: views[at * 3], x: views[at * 3 + 1], y: views[at * 3 + 2], over: over[at],
                closed: closed[at])
        }
    }
    var w: Int
    var h: Int
    var rate: Int
    /// The page's `devicePixelRatio`.
    var ratio: Double
    var frames: Int
    /// In the order they are seen.
    var pieces: [Piece]
    var legs: [Leg]
    var seconds: Double { Double(frames) / Double(rate) }
}

/// What one frame shows: where the camera is, and how far the mat is closed.
struct FilmLook: Equatable {
    var zoom: Double
    var x: Double
    var y: Double
    var over: Int
    var closed: Double

    func seen(_ box: CGRect) -> CGRect {
        CGRect(
            x: box.minX * zoom + x, y: box.minY * zoom + y, width: box.width * zoom,
            height: box.height * zoom)
    }
}

extension Film.Piece {
    /// Where it lies on the board.
    var box: CGRect {
        CGRect(
            x: -x / zoom, y: -y / zoom, width: Double(width) / zoom, height: Double(height) / zoom)
    }
}
