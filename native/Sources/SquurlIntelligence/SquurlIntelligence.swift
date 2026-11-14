/// On-device understanding of images, tier 0: text in images (`VisionTextRecognizer`), similar
/// images (`VisionFeaturePrinter`, `SimilarityIndex`) and suggested tags (`Tagger`), with
/// `ItemAnalyzer` as the one call per item. Only system frameworks: no network call or
/// downloaded model of its own, no AppKit, nothing written anywhere.
public enum SquurlIntelligence {
    public static let name = "intelligence"
}
