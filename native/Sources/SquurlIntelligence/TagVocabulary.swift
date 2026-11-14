/// The plain words Squurl suggests as tags, and which of the system classifier's labels count as
/// evidence for each. This table is the one place the mapping lives. A raw classifier label is
/// never a tag: a label that is not listed here is ignored.
///
/// Change the words, the labels or the threshold and bump `version`, so stored suggestions can be
/// redone.
public struct TagVocabulary: Sendable, Equatable {
    public let version: Int
    /// A label must reach this confidence to count. Below it the classifier is unsure.
    public let threshold: Float
    /// At most this many tags per image, strongest first.
    public let maxTags: Int
    /// Tag word to the classifier labels that suggest it.
    public let evidence: [String: [String]]

    public init(version: Int, threshold: Float, maxTags: Int, evidence: [String: [String]]) {
        self.version = version
        self.threshold = threshold
        self.maxTags = maxTags
        self.evidence = evidence
    }

    /// Every tag word, sorted.
    public var words: [String] { evidence.keys.sorted() }

    /// The vocabulary for a design library.
    public static let standard = TagVocabulary(
        version: 1, threshold: 0.35, maxTags: 3,
        evidence: [
            "poster": ["banner", "billboards"],
            "typography": ["document", "printed_page", "handwriting", "newspaper", "typewriter"],
            "illustration": ["illustrations", "painting", "graffiti", "art", "origami"],
            "photograph": [
                "people", "adult", "child", "baby", "crowd", "animal", "food", "plant", "flower",
                "outdoor", "sky", "blue_sky", "sunset_sunrise", "night_sky", "land", "mountain",
                "beach", "forest", "ocean", "water_body", "cityscape", "street",
            ],
            "pattern": ["polka_dots", "textile", "rangoli", "stained_glass"],
            "interface": ["screenshot"],
            "packaging": [
                "cardboard_box", "carton", "paper_bag", "bottle", "wine_bottle", "jar", "container",
                "gift",
            ],
            "architecture": [
                "building", "structure", "skyscraper", "house_single", "apartment", "arch",
                "bridge", "tower", "dome", "interior_room", "roof", "stairs", "monument", "castle",
            ],
            "object": [
                "furniture", "chair", "lamp", "consumer_electronics", "footwear", "shoes",
                "clothing", "jewelry", "housewares", "tableware", "tool", "vase", "timepiece",
                "camera", "bag", "eyeglasses", "headphones", "phone", "laptop", "watch",
            ],
            "map": ["map"],
            "diagram": ["diagram", "chart"],
        ])
}
