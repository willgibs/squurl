import CoreGraphics

extension ClearGround {
    /// What is painted behind a picture that is handed on as an opaque one, as an agent gets it: white
    /// paper, and the rule's dark or gray tile where that would swallow the picture.
    public static func tile(behind picture: CGImage) -> CGColor {
        switch behind(picture) {
        case nil, .light: CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1)
        case .some(let tile): tile.color
        }
    }
}
