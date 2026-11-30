import Darwin
import Foundation
import Testing

@testable import SquurlIPC

@Suite struct Framing {
    private func frames(_ framer: inout LineFramer) -> [LineFramer.Frame] {
        var out: [LineFramer.Frame] = []
        while let frame = framer.next() { out.append(frame) }
        return out
    }

    @Test func linesArriveWholeFromAnyChunking() {
        let stream = Data("{\"a\":1}\n{\"b\":2}\n\n{\"c\":3}\n".utf8)
        for size in [1, 2, 3, 7, stream.count] {
            var framer = LineFramer(maxLine: 100, hardCap: 200)
            var out: [LineFramer.Frame] = []
            var offset = 0
            while offset < stream.count {
                framer.append(stream[offset..<min(offset + size, stream.count)])
                out += frames(&framer)
                offset += size
            }
            #expect(
                out == [
                    .line(Data("{\"a\":1}".utf8)), .line(Data("{\"b\":2}".utf8)), .line(Data()),
                    .line(Data("{\"c\":3}".utf8)),
                ])
            #expect(!framer.hasPartialLine)
        }
    }

    @Test func aHalfLineWaitsForItsEnd() {
        var framer = LineFramer(maxLine: 100, hardCap: 200)
        framer.append(Data("{\"half\":".utf8))
        #expect(frames(&framer).isEmpty)
        #expect(framer.hasPartialLine)
        framer.append(Data("true}\n".utf8))
        #expect(frames(&framer) == [.line(Data("{\"half\":true}".utf8))])
    }

    @Test func aLongLineIsDiscardedAndReadingGoesOn() {
        var framer = LineFramer(maxLine: 10, hardCap: 100)
        framer.append(Data(repeating: 0x41, count: 6))
        framer.append(Data(repeating: 0x41, count: 6))
        framer.append(Data("AA\nok\n".utf8))
        #expect(frames(&framer) == [.tooLarge(14), .line(Data("ok".utf8))])
        // Exactly the limit is fine.
        framer.append(Data(repeating: 0x42, count: 10) + Data([0x0A]))
        #expect(frames(&framer) == [.line(Data(repeating: 0x42, count: 10))])
    }

    @Test func anUnfinishedLineAtTheHardCapStops() {
        var framer = LineFramer(maxLine: 10, hardCap: 50)
        for _ in 0..<4 { framer.append(Data(repeating: 0x41, count: 12)) }
        #expect(frames(&framer).isEmpty)
        framer.append(Data(repeating: 0x41, count: 2))
        #expect(framer.next() == .overflow)
        framer.append(Data("\n".utf8))
        #expect(framer.next() == .overflow)
    }

    @Test func limitsMayChangeBetweenFrames() {
        var framer = LineFramer(maxLine: 4, hardCap: 4)
        framer.append(Data("abc\n0123456789\n".utf8))
        #expect(framer.next() == .line(Data("abc".utf8)))
        framer.maxLine = 100
        framer.hardCap = 100
        #expect(framer.next() == .line(Data("0123456789".utf8)))
    }
}

@Suite struct Location {
    @Test func standardPathsFollowTheBundle() {
        let location = SocketLocation.personal(
            home: "/Users/u", appFolder: "Squurl Dev", bundleID: "com.squurl.dev")
        #expect(
            location.primarySocket
                == "/Users/u/Library/Application Support/Squurl Dev/run/core.sock")
        #expect(location.lockFile == "/Users/u/Library/Application Support/Squurl Dev/run/app.lock")
        #expect(location.fallbackSocket?.hasSuffix("/com.squurl.dev/core.sock") == true)
        #expect(location.candidates == [location.primarySocket, location.fallbackSocket!])
    }

    @Test func aPrimaryPathPastTheLimitIsSkipped() {
        let home = "/Users/" + String(repeating: "h", count: 60)
        let location = SocketLocation.personal(home: home)
        #expect(location.primarySocket.utf8.count > 103)
        #expect(location.candidates == [location.fallbackSocket!])
    }

    @Test func theOverrideIsTheOnlyCandidateInDebugBuilds() {
        let location = SocketLocation.standard(
            home: "/Users/u", environment: ["SQUURL_SOCKET": "/tmp/x.sock"])
        #if DEBUG
            #expect(location.candidates == ["/tmp/x.sock"])
        #else
            #expect(location.override == nil)
        #endif
    }

    @Test func aSupportOverrideMovesEverythingAndDropsTheFallback() {
        let location = SocketLocation.standard(
            home: "/Users/u", environment: ["SQUURL_SUPPORT": "/tmp/sq-dev"])
        #if DEBUG
            #expect(location.supportFolder == "/tmp/sq-dev")
            #expect(location.lockFile == "/tmp/sq-dev/run/app.lock")
            #expect(location.fallbackFolder == nil)
            #expect(location.override == nil)
            #expect(location.candidates == ["/tmp/sq-dev/run/core.sock"])
            #expect(
                SocketLocation.supportOverride(environment: ["SQUURL_SUPPORT": "/tmp/a"])
                    == "/tmp/a")
        #else
            #expect(location.supportFolder == "/Users/u/Library/Application Support/Squurl")
            #expect(
                SocketLocation.supportOverride(environment: ["SQUURL_SUPPORT": "/tmp/a"]) == nil)
        #endif
    }

    @Test func aSupportOverrideKeepsTheSocketOverride() {
        let location = SocketLocation.standard(
            home: "/Users/u",
            environment: ["SQUURL_SUPPORT": "/tmp/sq-dev", "SQUURL_SOCKET": "/tmp/x.sock"])
        #if DEBUG
            #expect(location.supportFolder == "/tmp/sq-dev")
            #expect(location.candidates == ["/tmp/x.sock"])
        #endif
    }

    @Test func aRelativeOrEmptySupportOverrideNeverMeansTheRealFolder() {
        #if DEBUG
            let relative = SocketLocation.supportOverride(environment: ["SQUURL_SUPPORT": "sq"])
            #expect(relative == FileManager.default.currentDirectoryPath + "/sq")
            #expect(
                SocketLocation.supportOverride(
                    environment: ["SQUURL_SUPPORT": ""], home: "/Users/u")
                    == "/Users/u/Library/Application Support/Squurl Debug")
        #else
            #expect(SocketLocation.supportOverride(environment: [:]) == nil)
        #endif
    }

    /// A debug build started without `SQUURL_SUPPORT` (by a person, a script or an agent) uses
    /// its own folder, never the person's support folder, socket, lock or fallback.
    @Test func aDebugBuildWithoutTheVariableNeverUsesThePersonsFolder() {
        let location = SocketLocation.standard(home: "/Users/u", environment: [:])
        #if DEBUG
            #expect(location.supportFolder == "/Users/u/Library/Application Support/Squurl Debug")
            #expect(location.fallbackFolder == nil)
            #expect(
                location.candidates
                    == ["/Users/u/Library/Application Support/Squurl Debug/run/core.sock"])
            let socketOnly = SocketLocation.standard(
                home: "/Users/u", environment: ["SQUURL_SOCKET": "/tmp/x.sock"])
            #expect(
                socketOnly.lockFile.hasPrefix("/Users/u/Library/Application Support/Squurl Debug/"))
        #else
            #expect(location == SocketLocation.personal(home: "/Users/u"))
        #endif
    }

    /// Under the override a path past the `sun_path` limit is not moved anywhere: no candidate,
    /// and the server reports it.
    @Test func aSessionSocketPastTheLimitIsReportedNotMoved() throws {
        #if DEBUG
            let folder = "/private/tmp/" + String(repeating: "f", count: 90)
            let location = SocketLocation.standard(environment: ["SQUURL_SUPPORT": folder])
            #expect(location.candidates.isEmpty)
            #expect(location.fallbackFolder == nil)
            #expect(location.supportFolder == folder)
        #endif
    }

    @Test func labels() {
        #expect(SocketProtocol.isValidLabel("claude-code"))
        #expect(SocketProtocol.isValidLabel("a"))
        #expect(!SocketProtocol.isValidLabel("Claude"))
        #expect(!SocketProtocol.isValidLabel("1abc"))
        #expect(!SocketProtocol.isValidLabel("../x"))
        #expect(!SocketProtocol.isValidLabel(String(repeating: "a", count: 33)))
    }
}

@Suite(.serialized) struct Files {
    private func mode(_ path: String) -> mode_t? { Posix.lstatus(path).map(Posix.permissions) }

    @Test func foldersSocketAndLockHaveTheirModes() throws {
        let rig = try Rig()
        defer { rig.finish() }
        let location = rig.place.location
        #expect(mode(location.supportFolder) == 0o700)
        #expect(mode(location.runFolder) == 0o700)
        #expect(mode(location.lockFile) == 0o600)
        let socket = try #require(Posix.lstatus(location.primarySocket))
        #expect(Posix.isSocket(socket))
        #expect(Posix.permissions(socket) == 0o600)
        #expect(rig.server.path == location.primarySocket)
        // The temporary bind name is gone.
        let names = try FileManager.default.contentsOfDirectory(atPath: location.runFolder)
        #expect(Set(names) == ["core.sock", "app.lock"])
    }

    @Test func aWrongFolderModeIsReset() throws {
        let place = Place()
        defer { place.remove() }
        try FileManager.default.createDirectory(
            atPath: place.location.runFolder, withIntermediateDirectories: true)
        chmod(place.location.supportFolder, 0o755)
        chmod(place.location.runFolder, 0o777)
        let lock = try InstanceLock.acquire(place.location)
        _ = lock
        #expect(mode(place.location.supportFolder) == 0o700)
        #expect(mode(place.location.runFolder) == 0o700)
    }

    @Test func aLinkedRunFolderStopsTheService() throws {
        let place = Place()
        defer { place.remove() }
        mkdir(place.location.supportFolder, 0o700)
        mkdir(place.base + "/elsewhere", 0o700)
        symlink(place.base + "/elsewhere", place.location.runFolder)
        #expect(throws: SocketSetupError.self) { try InstanceLock.acquire(place.location) }
        // Nothing was written through the link.
        #expect(
            try FileManager.default.contentsOfDirectory(atPath: place.base + "/elsewhere") == [])
    }

    @Test func aSecondInstanceIsRefusedByTheLock() throws {
        let place = Place()
        defer { place.remove() }
        let first = try InstanceLock.acquire(place.location)
        #expect(throws: SocketSetupError.alreadyRunning) {
            try InstanceLock.acquire(place.location)
        }
        _ = first
    }
}
