import Foundation
import Testing

@testable import SquurlShell

@Suite struct FrameRateLookupTests {
    /// A WebKit whose feature objects lost the `key` property must report `featureNotFound`, not
    /// crash the app with an Objective-C exception.
    @MainActor @Test func featureWithoutKeyPropertyDoesNotCrash() {
        #expect(FrameRateOverride.feature(in: [NSObject()], key: "Anything") == nil)
    }
}
