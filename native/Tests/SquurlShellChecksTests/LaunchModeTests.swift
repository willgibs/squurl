import AppKit
import SquurlShell
import Testing

@testable import SquurlShellChecks

/// What a copy started for a check may never do to the person at the Mac: show its window, take the
/// focus or stand in the Dock.
@MainActor @Suite struct LaunchModeTests {
    private func mode(_ arguments: String...) -> LaunchMode? {
        LaunchMode(arguments: ["Squurl"] + arguments)
    }

    private func window(_ mode: LaunchMode) -> (unseen: Bool, offScreen: Bool) {
        var configuration = ShellConfiguration(
            interfaceRoot: URL(filePath: "/"), mediaResolver: NoMediaResolver(),
            commandHandler: { _, _ in "null" }, isDebugBuild: true)
        mode.hideWindow(in: &configuration)
        return (configuration.windowUnseen, configuration.windowOffScreen)
    }

    @Test func aCopyAPersonStartsIsForNoCheck() {
        #expect(mode() == nil)
        #expect(mode("--library", "/tmp/A.squurllibrary") == nil)
        #expect(mode("/tmp/picture.png") == nil)
        // The pictures need a folder.
        #expect(mode("--pictures") == nil)
    }

    @Test func noCheckShowsItsWindowOrStandsInTheDock() throws {
        for arguments in [
            ["--smoke"], ["--off-screen"], ["--pictures", "/tmp/p"], ["--bench"],
            ["--bench-launch"], ["--bench", "--bench-ingest", "/tmp/art"],
            ["--bench-boards", "mix-500"],
        ] {
            let mode = try #require(LaunchMode(arguments: ["Squurl"] + arguments), "\(arguments)")
            let (unseen, offScreen) = window(mode)
            #expect(unseen != offScreen, "\(arguments)")
            #expect(mode.policy != .regular, "\(arguments)")
        }
    }

    /// Run by hand (`just bench window`), to time frames on the screen.
    @Test func onlyTheBenchThatTimesFramesShowsItsWindow() throws {
        let timed = try #require(mode("--bench", "--bench-window"))
        #expect(window(timed) == (false, false))
        #expect(timed.policy == .accessory)
    }

    @Test func theOnesThatServeTheirOwnFolderAreTheSmokeRunAndTheBench() throws {
        #expect(try #require(mode("--smoke")).isTemporary)
        #expect(try #require(mode("--bench-launch")).isTemporary)
        #expect(try !#require(mode("--off-screen")).isTemporary)
        #expect(try !#require(mode("--pictures", "/tmp/p")).isTemporary)
    }

    @Test func theBenchIsReadWhole() throws {
        guard
            case .bench(let ingest)? = mode("--bench", "--bench-ingest", "/tmp/art"),
            case .bench(let boards)? = mode(
                "--bench-boards", "mix-500,mix-5000", "--bench-rounds", "2", "--bench-pictures")
        else {
            Issue.record("not the bench")
            return
        }
        #expect(ingest.ingest?.path == "/tmp/art" && ingest.boards == nil && !ingest.launchOnly)
        #expect(boards.boards?.boards == ["mix-500", "mix-5000"])
        #expect(boards.boards?.rounds == 2 && boards.boards?.pictures == true)
    }
}
