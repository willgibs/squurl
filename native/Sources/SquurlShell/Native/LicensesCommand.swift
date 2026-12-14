import Foundation

/// `shell.licenses`: what Squurl is built from, for About's "Open-source licenses". The file is
/// the app's own `THIRD-PARTY-NOTICES.json` in its Resources; the command takes no path.
enum Licenses {
    /// The most the file may weigh (it is about 40 KB today).
    static let maxBytes = 1_048_576

    struct Package: Decodable {
        var name: String
        var version: String
        var license: String
        var text: String
    }
    struct File: Decodable { var packages: [Package] }

    /// Reads and checks the file; any fault is an error, never a partial list.
    static func read(_ url: URL?) throws -> String {
        guard let url else { throw BridgeError.failed("the licenses are not in this build") }
        let data: Data
        do {
            let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
            guard size <= maxBytes else {
                throw BridgeError.failed("the licenses file is too large")
            }
            data = try Data(contentsOf: url)
        } catch let error as BridgeError {
            throw error
        } catch {
            throw BridgeError.failed("the licenses could not be read")
        }
        guard data.count <= maxBytes else {
            throw BridgeError.failed("the licenses file is too large")
        }
        guard let file = try? JSONDecoder().decode(File.self, from: data) else {
            throw BridgeError.failed("the licenses file is not valid")
        }
        return ShellPayload.encode([
            "packages": file.packages.map {
                ["name": $0.name, "version": $0.version, "license": $0.license, "text": $0.text]
            }
        ])
    }
}

extension NativeCommands {
    func registerLicensesCommand(on bridge: ShellBridge) {
        // Reads no payload: the page cannot name a file.
        bridge.register("shell.licenses") { [weak self] _ in
            guard let self else { return "null" }
            return try Licenses.read(self.licensesFile)
        }
    }
}

/// The macOS version as `shell.info` reports it: major and minor, and the patch when it is not 0.
func macOSVersionText(_ version: OperatingSystemVersion) -> String {
    version.patchVersion == 0
        ? "\(version.majorVersion).\(version.minorVersion)"
        : "\(version.majorVersion).\(version.minorVersion).\(version.patchVersion)"
}
