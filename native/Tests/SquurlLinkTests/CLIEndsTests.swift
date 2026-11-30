import Foundation
import SquurlIPC
import SquurlMCP
import SquurlModels
import Testing

@testable import squurl

/// Three loose ends of the command line: `--version`, `search --in`, and a socket path that
/// is too long (`docs/protocols/cli.md`).
@Suite struct CLIEndsTests {
    @Test func versionIsTheDocumentedForm() throws {
        #expect(Squurl.configuration.version == "squurl \(AppVersion.current) (api \(API.version))")
        #expect(MCPConfiguration().serverVersion == AppVersion.current)
        // What `squurl mcp` reports as `serverInfo.version`: the bare app version.
        #expect(MCP.configuration(label: nil, log: { _ in }).serverVersion == AppVersion.current)
    }

    @Test func theAppVersionMatchesTheXcodeProject() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let project = try String(
            contentsOf: root.appendingPathComponent("App/project.yml"), encoding: .utf8)
        // Every MARKETING_VERSION line (a configuration could override the base one).
        let versions = project.split(separator: "\n").compactMap { line -> String? in
            let parts = line.split(separator: ":", maxSplits: 1)
            guard parts.count == 2,
                parts[0].trimmingCharacters(in: .whitespaces) == "MARKETING_VERSION"
            else { return nil }
            return parts[1].trimmingCharacters(in: .whitespaces.union(["\""]))
        }
        #expect(!versions.isEmpty)
        #expect(versions.allSatisfy { $0 == AppVersion.current }, "\(versions)")
    }

    @Test(arguments: API.ItemScope.allCases.map(\.rawValue))
    func searchAcceptsEveryContractScope(_ scope: String) throws {
        _ = try Squurl.parseAsRoot(["search", "--in", scope])
    }

    /// The help and the refusal name the same scopes, in the contract's order, as cli.md does.
    @Test func searchNamesTheScopesInTheContractsOrder() {
        let names = "library, unsorted, hidden, trash or all"
        #expect(Search.scopes == names)
        #expect(Squurl.helpMessage(for: Search.self, columns: 300).contains("\(names)."))
        do {
            _ = try Squurl.parseAsRoot(["search", "--in", "everywhere"])
            Issue.record("parsed --in everywhere")
        } catch {
            #expect(Squurl.message(for: error) == "--in must be \(names)")
        }
    }

    @Test func aSocketPathThatIsTooLongIsSaidSo() async {
        let folder = "/tmp/" + String(repeating: "a", count: 110)
        let location = SocketLocation(supportFolder: folder, fallbackFolder: nil)
        let problem = CLI.socketProblem(for: location)
        #expect(problem == CLI.pathTooLong)
        #expect(
            CLI.socketProblem(for: SocketLocation(supportFolder: "/tmp/s", fallbackFolder: nil))
                == nil)
        // A short fallback rescues a long primary path.
        #expect(
            CLI.socketProblem(for: SocketLocation(supportFolder: folder, fallbackFolder: "/tmp/f"))
                == nil)
        // An override is the one path: a long one is not rescued by a short folder.
        #expect(
            CLI.socketProblem(
                for: SocketLocation(
                    supportFolder: "/tmp/s", fallbackFolder: nil, override: folder + "/core.sock"))
                == CLI.pathTooLong)
        // The line asks nothing a person cannot do: there is no folder for them to shorten.
        #expect(!CLI.pathTooLong.contains("Shorten"))

        let printed = Printed()
        let search = await CLI(
            link: cliLink(location), output: printed.output(), socketProblem: problem
        ).search(CLI.SearchRequest())
        #expect(search == 3)
        #expect(printed.err == [CLI.pathTooLong])

        let said = Printed()
        let status = await CLI(
            link: cliLink(location), output: said.output(), socketProblem: problem
        ).status()
        #expect(status == 0)
        #expect(said.out == [CLI.pathTooLong])
    }
}
