import SquurlIntelligence
import Testing

/// Each kind of reading names the method that made it, and the store keeps that name with the
/// item (`item_analysis.text_method`, `tags_method`, `vector_method`; AnalysisVisionTests checks
/// they are stored). A build that reads better raises its method here, and only after the queue
/// reads older items again (docs/compatibility.md, "What a reading was made with"). Changing one
/// of these strings without that lane leaves every item read the old way, with nothing to say so.
@Suite struct ReaderMethodTests {
    @Test func theThreeReadersNameTheirMethods() {
        #expect(VisionTextRecognizer.method == "vision-text/r3/accurate/auto/lc/v1")
        #expect(VisionImageClassifier.method == "vision-classify/r2")
        #expect(VisionFeaturePrinter.method == "vision-featureprint/r2/scale-fill/i8/v2")
    }
}
