import Foundation
import SquurlModels
import Testing

@testable import squurl

/// The command line of 1.0.0, frozen in `packages/api/frozen/1.0.0/cli.json`: within 1.x no
/// command or flag is removed, a flag that takes a value keeps taking one and a flag that takes
/// none keeps taking none, and each error code keeps its exit code (`docs/protocols/cli.md`).
/// The file was written once by this suite with `SQUURL_WRITE_FROZEN=1`; it is never edited
/// (`packages/api/src/frozen.test.ts` holds its checksum).
@Suite struct FrozenCommandLineTests {
    static let frozenFile = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .deletingLastPathComponent().appending(path: "packages/api/frozen/1.0.0/cli.json")

    struct Surface: Equatable {
        /// `squurl search` to its flags, each to whether it takes a value.
        var commands: [String: [String: Bool]]
        /// Each error code to the exit code the command line ends with.
        var exitCodes: [String: Int]

        var json: [String: Any] {
            [
                "commands": commands.mapValues { flags in flags.mapValues { ["takesValue": $0] } },
                "exitCodes": exitCodes,
            ]
        }

        init(commands: [String: [String: Bool]], exitCodes: [String: Int]) {
            self.commands = commands
            self.exitCodes = exitCodes
        }

        init(json: [String: Any]) {
            let commands = json["commands"] as? [String: [String: [String: Bool]]] ?? [:]
            self.commands = commands.mapValues { $0.mapValues { $0["takesValue"] ?? false } }
            exitCodes = json["exitCodes"] as? [String: Int] ?? [:]
        }
    }

    /// The commands and flags as swift-argument-parser describes the built `squurl`.
    static func current() throws -> Surface {
        let squurl = try #require(MCPCommandTests.executable, "squurl beside the tests")
        let process = Process()
        process.executableURL = URL(fileURLWithPath: squurl)
        process.arguments = ["--experimental-dump-help"]
        let pipe = Pipe()
        process.standardOutput = pipe
        try process.run()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        let info = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
        var commands: [String: [String: Bool]] = [:]
        func walk(_ command: [String: Any], _ path: String) {
            var flags: [String: Bool] = [:]
            for argument in command["arguments"] as? [[String: Any]] ?? [] {
                let kind = argument["kind"] as? String
                guard kind == "option" || kind == "flag" else { continue }
                for name in argument["names"] as? [[String: Any]] ?? [] {
                    let text = name["name"] as? String ?? ""
                    let dashes = name["kind"] as? String == "long" ? "--" : "-"
                    flags[dashes + text] = kind == "option"
                }
            }
            commands[path] = flags
            for sub in command["subcommands"] as? [[String: Any]] ?? [] {
                walk(sub, "\(path) \(sub["commandName"] as? String ?? "?")")
            }
        }
        walk(try #require(info["command"] as? [String: Any]), "squurl")
        var exitCodes: [String: Int] = [:]
        for code in API.ErrorCode.allCases {
            let failure = CLI.failure(
                from: ["code": code.rawValue, "message": "m"], command: "items.query")
            exitCodes[code.rawValue] = Int(failure.code)
        }
        return Surface(commands: commands, exitCodes: exitCodes)
    }

    static func frozen() throws -> Surface {
        let object = try JSONSerialization.jsonObject(with: Data(contentsOf: frozenFile))
        return Surface(json: try #require(object as? [String: Any]))
    }

    static func breaks(was: Surface, now: Surface) -> [String] {
        var out: [String] = []
        for (command, flags) in was.commands.sorted(by: { $0.key < $1.key }) {
            guard let current = now.commands[command] else {
                out.append("\(command): command is gone")
                continue
            }
            for (flag, takesValue) in flags.sorted(by: { $0.key < $1.key }) {
                switch current[flag] {
                case nil: out.append("\(command): \(flag) is gone")
                case .some(let now) where now != takesValue:
                    out.append(
                        "\(command): \(flag) \(takesValue ? "takes a value" : "takes none") -> \(now ? "takes a value" : "takes none")"
                    )
                default: break
                }
            }
        }
        for (code, exit) in was.exitCodes.sorted(by: { $0.key < $1.key }) {
            if let current = now.exitCodes[code], current == exit { continue }
            out.append(
                "exit code of \(code): \(exit) -> \(now.exitCodes[code].map(String.init) ?? "none")"
            )
        }
        return out
    }

    @Test func theCommandLineKeepsEveryPromiseOf1_0_0() throws {
        let current = try Self.current()
        #expect(current.commands["squurl search"]?["--json"] != nil)
        #expect(current.exitCodes["NOT_FOUND"] == 6)
        if ProcessInfo.processInfo.environment["SQUURL_WRITE_FROZEN"] == "1",
            !FileManager.default.fileExists(atPath: Self.frozenFile.path)
        {
            let text = try JSONSerialization.data(
                withJSONObject: current.json, options: [.prettyPrinted, .sortedKeys])
            try (text + Data("\n".utf8)).write(to: Self.frozenFile)
        }
        let breaks = Self.breaks(was: try Self.frozen(), now: current)
        #expect(breaks.isEmpty, "\(breaks.joined(separator: "\n"))")
    }

    @Test func eachBreakIsOneLineNamingTheCommandAndTheFlag() throws {
        let was = try Self.frozen()
        var now = was
        now.commands["squurl show"] = nil
        now.commands["squurl search"]?["--json"] = nil
        now.commands["squurl search"]?["--limit"] = false
        now.exitCodes["NOT_FOUND"] = 1
        #expect(
            Self.breaks(was: was, now: now) == [
                "squurl search: --json is gone",
                "squurl search: --limit takes a value -> takes none",
                "squurl show: command is gone",
                "exit code of NOT_FOUND: 6 -> 1",
            ])
        var grown = was
        grown.commands["squurl new"] = ["--json": false]
        grown.commands["squurl search"]?["--new"] = true
        grown.exitCodes["NEW_CODE"] = 1
        #expect(Self.breaks(was: was, now: grown).isEmpty)
    }
}
