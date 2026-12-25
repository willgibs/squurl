import Foundation

/// Which library the app opens, or whether it shows the sample library instead.
///
/// - Default: `~/Pictures/Squurl/Main.squurllibrary`, created when missing.
/// - `--library <path>` or `SQUURL_LIBRARY=<path>`: another library (tests, development, the
///   smoke check). The launch argument wins over the environment.
/// - `--sample-library` or `SQUURL_SAMPLE_LIBRARY=1`: the bundled sample library in the page, for
///   demos. No library is opened at all.
public enum LibraryChoice: Equatable, Sendable {
    case library(URL)
    case sample

    public static let libraryEnvironment = "SQUURL_LIBRARY"
    public static let sampleEnvironment = "SQUURL_SAMPLE_LIBRARY"
    public static let libraryArgument = "--library"
    public static let sampleArgument = "--sample-library"

    /// `~/Pictures/Squurl/Main.squurllibrary`.
    public static func defaultLibrary(home: URL = FileManager.default.homeDirectoryForCurrentUser)
        -> URL
    {
        home.appending(path: "Pictures/Squurl/Main.squurllibrary", directoryHint: .isDirectory)
    }

    public static func resolve(
        arguments: [String], environment: [String: String],
        home: URL = FileManager.default.homeDirectoryForCurrentUser
    ) -> LibraryChoice {
        if arguments.contains(sampleArgument) || environment[sampleEnvironment] == "1" {
            return .sample
        }
        if let index = arguments.firstIndex(of: libraryArgument),
            arguments.indices.contains(index + 1), !arguments[index + 1].isEmpty
        {
            return .library(Self.url(arguments[index + 1]))
        }
        if let path = environment[libraryEnvironment], !path.isEmpty {
            return .library(Self.url(path))
        }
        return .library(defaultLibrary(home: home))
    }

    /// Whether a library was named for this run (`--library`, `SQUURL_LIBRARY`).
    public static func isNamed(arguments: [String], environment: [String: String]) -> Bool {
        if case .library(let url) = resolve(arguments: arguments, environment: environment) {
            return url != defaultLibrary()
        }
        return false
    }

    private static func url(_ path: String) -> URL {
        URL(filePath: (path as NSString).expandingTildeInPath, directoryHint: .isDirectory)
            .standardizedFileURL
    }
}
