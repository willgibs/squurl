import SquurlIntelligence
import Testing

/// Each kind of reading names the method that made it, and the store keeps that name with the
/// item (`item_analysis.text_method`, `tags_method`, `vector_method`; AnalysisVisionTests checks
/// they are stored). A build that reads better names a new method here (docs/compatibility.md,
/// "What a reading was made with"); reading older items again is a later lane's, and until it
/// lands, changing one of these strings leaves every item read the old way.
@Suite struct ReaderMethodTests {
    @Test func theThreeReadersNameTheirMethods() {
        #expect(VisionTextRecognizer.method == "vision-text/r3/accurate/auto/lc/v1")
        #expect(VisionImageClassifier.method == "vision-classify/r2")
        #expect(VisionFeaturePrinter.method == "vision-featureprint/r2/scale-fill/i8/v2")
    }
}
