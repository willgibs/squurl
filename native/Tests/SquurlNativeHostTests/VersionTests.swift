import Foundation
import SquurlModels
import Testing

@testable import SquurlNativeHost

/// The extension and the app learn each other's version (native-host.md, "Versions").
@Suite struct VersionTests {
    @Test func theStatusReplyCarriesTheAppsVersion() async {
        let place = Place()
        defer { place.remove() }
        for message in [#"{"host":"status"}"#, #"{"host":"status","extensionVersion":"0.0.0"}"#] {
            let reply = json(await place.host().handle(Data(message.utf8)))
            #expect(reply["host"] as? String == "status")
            #expect(reply["appVersion"] as? String == AppVersion.current)
        }
    }

    /// At 1.0 the floor is 0.0.0: no extension is refused yet.
    @Test func noExtensionIsRefusedAtTheFirstFloor() {
        #expect(NativeHost.lowestExtensionVersion == "0.0.0")
        #expect(!NativeHost.isTooOld("0.0.0", lowest: NativeHost.lowestExtensionVersion))
    }

    @Test(arguments: [
        ("1.1.9", true), ("1.2.0", false), ("1.10.0", false), ("0.9.99", true), ("2.0.0", false),
    ])
    func versionsAreComparedByNumber(_ version: String, _ tooOld: Bool) {
        #expect(NativeHost.isTooOld(version, lowest: "1.2.0") == tooOld)
    }

    /// A message with no version, or none that reads as one, is served as today.
    @Test(
        arguments: [
            nil, "", "1.2", "1.x.0", "-1.0.0", "1.0.0-beta", "１.0.0", "1.0.0.0", "01.0", "١.0.0",
            "1.0.\u{0}", "1.\n0.0", "99999999999999999999.0.0",
            String(repeating: "1", count: 10_000),
            String(repeating: "1.", count: 5_000) + "0",
        ] as [String?])
    func whatIsNotAVersionIsServed(_ version: String?) {
        #expect(!NativeHost.isTooOld(version, lowest: "1.2.0"))
        #expect(!NativeHost.isTooOld(7, lowest: "1.2.0"))
    }

    /// A request from an extension below the floor gets the error the popup maps; a request
    /// that names no version reaches the app (here: no token, so not paired) as today.
    @Test func aTooOldExtensionIsToldToUpdate() async {
        let place = Place()
        defer { place.remove() }
        let host = place.host(oldestServed: "1.2.0")
        let old = bytes([
            "v": 1, "id": "o-1", "command": "library.info", "params": [:],
            "extensionVersion": "1.1.0",
        ])
        let reply = json(await host.handle(old))
        let error = reply["error"] as? [String: Any]
        #expect(reply["id"] as? String == "o-1")
        #expect(error?["code"] as? String == "INVALID")
        #expect(error?["message"] as? String == "Update the Squurl extension to keep saving.")
        #expect((error?["details"] as? [String: Any])?["reason"] as? String == "extension_too_old")
        for message in [
            bytes(["v": 1, "id": "o-2", "command": "library.info", "params": [:]]),
            bytes([
                "v": 1, "id": "o-3", "command": "library.info", "params": [:],
                "extensionVersion": "1.2.0",
            ]),
        ] {
            #expect(failure(await host.handle(message)).reason == "not_paired")
        }
        #expect(place.entries().isEmpty)
    }

    /// A capture that names the extension's version is queued as one that does not.
    @Test func aCaptureWithAVersionIsQueued() async {
        let place = Place()
        defer { place.remove() }
        place.writeToken()
        let message = bytes([
            "v": 1, "id": "o-4", "command": "items.add", "extensionVersion": "0.0.0",
            "params": ["inputs": [["kind": "url", "url": "https://example.com/"]]],
        ])
        let reply = json(await place.host().handle(message))
        #expect(reply["host"] as? String == "queued")
    }
}
