import Foundation

extension AppUpdates {
    /// `{}`: an object, whatever it holds; `null`, an array or a number is refused.
    struct Empty: Decodable {
        private struct Key: CodingKey {
            var stringValue: String
            var intValue: Int? { nil }
            init(stringValue: String) { self.stringValue = stringValue }
            init?(intValue: Int) { nil }
        }

        init(from decoder: any Decoder) throws { _ = try decoder.container(keyedBy: Key.self) }
    }
    struct Automatic: Decodable { var on: Bool }
    struct Note: Decodable { var version: String }

    /// The six `shell.*` update commands and the `shell.updateChanged` event (BRIDGE.md,
    /// "Updates"). The page subscribes to the event before it asks for the state.
    public func register(on bridge: ShellBridge) {
        bridge.register("shell.updateState") { [weak self] payload in
            _ = try ShellPayload.decode(Empty.self, payload)
            return self?.state.json ?? "null"
        }
        bridge.register("shell.checkForUpdates") { [weak self] payload in
            _ = try ShellPayload.decode(Empty.self, payload)
            self?.check()
            return "{}"
        }
        bridge.register("shell.setAutomaticUpdateChecks") { [weak self] payload in
            let change = try ShellPayload.decode(Automatic.self, payload)
            self?.setAutomatic(change.on)
            return "{}"
        }
        bridge.register("shell.restartToUpdate") { [weak self] payload in
            _ = try ShellPayload.decode(Empty.self, payload)
            guard self?.restartToUpdate() == true else {
                throw BridgeError.failed("no update is ready to install")
            }
            return "{}"
        }
        bridge.register("shell.dismissUpdateNote") { [weak self] payload in
            let note = try ShellPayload.decode(Note.self, payload)
            guard (1...UpdatesFile.maxVersion).contains(note.version.unicodeScalars.count) else {
                throw BridgeError.badRequest(
                    "version must be 1 to \(UpdatesFile.maxVersion) characters")
            }
            self?.dismissNote(note.version)
            return "{}"
        }
        bridge.register("shell.acknowledgeUpdated") { [weak self] payload in
            _ = try ShellPayload.decode(Empty.self, payload)
            self?.acknowledgeUpdated()
            return "{}"
        }
        onChange.append { [weak bridge] state in
            bridge?.emit("shell.updateChanged", payload: state.json)
        }
    }
}
