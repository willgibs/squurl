import SquurlModels

extension API.BoardCrop {
    /// Whether it ends inside its picture: a millionth over is rounding.
    var isInPicture: Bool { x + w <= 1.000001 && y + h <= 1.000001 }
}

extension BoardLayout {
    static func captionRoom(_ letters: Int, width: Double) -> Double {
        BoardCaption.room(letters, width: width)
    }
}
