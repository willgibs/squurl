import Foundation
import Testing

@testable import SquurlShell

@Suite struct ConfigurationTests {
    @Test func devServerOnlyInDebugWithSwitch() {
        let on = ["SQUURL_UI_DEV": "1"]
        #expect(
            ShellConfiguration.devServer(environment: on, isDebugBuild: true)?.absoluteString
                == "http://localhost:5173/")
        #expect(ShellConfiguration.devServer(environment: on, isDebugBuild: false) == nil)
        #expect(ShellConfiguration.devServer(environment: [:], isDebugBuild: true) == nil)
        #expect(
            ShellConfiguration.devServer(environment: ["SQUURL_UI_DEV": "0"], isDebugBuild: true)
                == nil)
    }

    @Test func frameProbeSwitch() {
        #expect(ShellConfiguration.frameProbe(environment: ["SQUURL_FRAME_PROBE": "1"]))
        #expect(!ShellConfiguration.frameProbe(environment: [:]))
    }

    @Test func mediaErrorsCarryCORS() {
        #expect(MediaResponseHead.commonHeaders["Access-Control-Allow-Origin"] == "*")
    }
}
