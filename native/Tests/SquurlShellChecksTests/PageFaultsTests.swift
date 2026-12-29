import Foundation
import SquurlShell
import Testing

@testable import SquurlShellChecks

/// A run fails on what a page was refused, or said to nobody, unless a check asked for just that.
@MainActor @Suite struct PageFaultsTests {
    let faults = PageFaults()

    private func core(
        _ command: String, code: String?, on page: PageFaults.Page = .panel, opened: Bool = false
    ) throws {
        let asked = #"{"v":1,"id":"1","command":"\#(command)","params":{}}"#
        let payload =
            opened
            ? String(
                decoding: try JSONSerialization.data(
                    withJSONObject: ["move": "mov_1", "request": asked]), as: UTF8.self)
            : asked
        let request = BridgeRequest(
            command: opened
                ? CoreConnection.openedRequestCommand : CoreConnection.requestCommand,
            payload: payload)
        let reply =
            code.map { #"{"v":1,"id":"1","status":"error","error":{"code":"\#($0)"}}"# }
            ?? #"{"v":1,"id":"1","status":"ok","result":{"note":"an \"error\" in its words"}}"#
        faults.answered(page, request, reply: reply, error: nil)
    }

    @Test func namesThePageAndTheCommandOfARefusal() throws {
        try core("searches.list", code: "SCOPE_DENIED")
        try core("searches.list", code: "ACCESS_DENIED", on: .window, opened: true)
        faults.answered(
            .window, BridgeRequest(command: "shell.nothing", payload: "{}"), reply: nil,
            error: #"{"code":"unknown_command","message":"no such command"}"#)
        #expect(
            faults.report == [
                "the panel over other apps asked searches.list: SCOPE_DENIED (while it ran)",
                "an opened collection file asked searches.list: ACCESS_DENIED (while it ran)",
                "the window asked shell.nothing: unknown_command (while it ran)",
            ])
    }

    /// What is not there, or not right, is an answer like another: the page says it or tries again.
    @Test func otherAnswersAreNoRefusals() throws {
        try core("items.get", code: nil)
        try core("items.get", code: "NOT_FOUND")
        faults.answered(
            .window, BridgeRequest(command: "items.query", payload: "{}"), reply: nil,
            error: #"{"code":"busy","message":"too many"}"#)
        #expect(faults.report.isEmpty)
    }

    /// One refusal is taken for each that was asked for, of that command and on that page.
    @Test func whatACheckAskedForIsMeantOnce() throws {
        faults.mean("items.trash", on: .panel)
        try core("items.trash", code: "SCOPE_DENIED", on: .window)
        try core("items.trash", code: "SCOPE_DENIED")
        #expect(faults.report.count == 1)
        try core("items.trash", code: "SCOPE_DENIED")
        #expect(faults.report.count == 2)
    }

    /// The page is right a frame later, and whether it comes to that is up to the machine's pace.
    @Test func sizesThatSettleLateAreNamedAndNoFault() {
        let words = "an error: ResizeObserver loop completed with undelivered notifications."
        faults.heard(.window, words + " Left: div.sq-board is 640 by 480, told 640 by 500")
        #expect(faults.report.isEmpty)
        #expect(faults.late.map(\.during) == ["it ran"])
        faults.heard(.window, "an error: TypeError: undefined is not an object")
        #expect(faults.report.count == 1)
    }

    @Test func whatACheckAskedForHasToCome() {
        faults.mean("items.trash", on: .panel)
        #expect(
            faults.report == [
                "the panel over other apps: items.trash was meant to be refused, and was not"
            ])
    }
}

/// A picture shows an error only where its state is there to show one.
@MainActor @Suite struct ErrorsInPicturesTests {
    private func judge(_ said: [String], in state: String) -> String? {
        ShellPictures.judge(said, in: state, meant: ["broken": "could not be opened"])
    }

    @Test func anErrorNobodyNamedIsWrong() {
        #expect(judge([], in: "grid") == nil)
        #expect(judge(["The library could not be opened"], in: "grid") != nil)
    }

    @Test func aNamedOneHasToStandThereAlone() {
        #expect(judge(["“Smart ring” could not be opened"], in: "broken") == nil)
        #expect(judge([], in: "broken") != nil)
        #expect(judge(["It could not be opened", "It could not be saved"], in: "broken") != nil)
    }

    /// A picture's name ends with its look and its width; the state is what stands before them.
    @Test func theNamesOfStatesAreRead() {
        #expect(ShellPictures.state(of: "focus-svg-undrawn-light-narrow") == "focus-svg-undrawn")
    }
}
