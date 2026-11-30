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
        #expect(Squurl.configuration.version == "squurl 0.0.0 (api \(API.version))")
        #expect(Squurl.configuration.version == "squurl \(AppVersion.current) (api 0.5.0)")
        #expect(MCPConfiguration().serverVersion == AppVersion.current)
    }

    @Test func theAppVersionMatchesTheXcodeProject() throws {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let project = try String(
            contentsOf: root.appendingPathComponent("App/project.yml"), encoding: .utf8)
        #expect(project.contains("MARKETING_VERSION: \"\(AppVersion.current)\""))
    }

    @Test(arguments: API.ItemScope.allCases.map(\.rawValue))
    func searchAcceptsEveryContractScope(_ scope: String) throws {
        _ = try Squurl.parseAsRoot(["search", "--in", scope])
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
