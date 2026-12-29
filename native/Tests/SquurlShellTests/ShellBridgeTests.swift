import Foundation
import Testing

@testable import SquurlShell

/// Holds core requests until opened.
actor Gate {
    private var waiters: [CheckedContinuation<Void, Never>] = []
    private var isOpen = false
    private(set) var entered = 0

    func pass() async {
        entered += 1
        if isOpen { return }
        await withCheckedContinuation { waiters.append($0) }
    }

    func open() {
        isOpen = true
        for waiter in waiters { waiter.resume() }
        waiters.removeAll()
    }
}

@MainActor @Suite struct ShellBridgeTests {
    let body: [String: Any] = ["v": 1, "cmd": "items.query", "payload": "{}"]

    /// A busy page cannot pile up unbounded work: past the limit a request is refused at once.
    @Test func refusesRequestsBeyondTheInFlightLimit() async throws {
        let gate = Gate()
        let bridge = ShellBridge(
            commandHandler: { _, _ in
                await gate.pass()
                return "1"
            }, isAllowedOrigin: { _ in true })
        let limit = ShellBridge.maxInFlight
        let body = self.body
        var held: [Task<String?, Never>] = []
        for _ in 0..<limit {
            held.append(Task { @MainActor in await bridge.handle(body).0 as? String })
        }
        while await gate.entered < limit { await Task.yield() }

        // One more: refused at once, never reaching the core. Give it time to get to the gate if
        // it is wrongly let through, then open the gate so the test fails instead of hanging.
        let extra = Task { @MainActor in await bridge.handle(body).1 }
        try await Task.sleep(for: .milliseconds(300))
        #expect(await gate.entered == limit)
        await gate.open()
        let refused = await extra.value
        let error = try JSONDecoder().decode(
            BridgeError.self, from: Data(try #require(refused).utf8))
        #expect(error.code == "busy")

        for task in held { #expect(await task.value == "1") }
        #expect(await bridge.handle(body).0 as? String == "1")
    }

    /// Whoever listens hears the answer of the core, and a refusal by the bridge itself.
    @Test func tellsHowEachRequestWasAnswered() async {
        let bridge = ShellBridge(
            commandHandler: { request, _ in
                guard request == "items.query" else { throw BridgeError.forbidden }
                return "1"
            }, isAllowedOrigin: { _ in true })
        var heard: [String] = []
        bridge.onAnswer = { heard.append("\($0.command) \($1 ?? "-") \($2 != nil)") }
        _ = await bridge.handle(body)
        _ = await bridge.handle(["v": 1, "cmd": "items.trash", "payload": "{}"])
        #expect(heard == ["items.query 1 false", "items.trash - true"])
    }

    /// Two quick choices keep the later one: messages are begun in the order they came.
    @Test func beginsMessagesInTheOrderTheyCame() async {
        @MainActor final class Seen {
            var begun: [String] = []
            var answered = 0
        }
        let seen = Seen()
        let bridge = ShellBridge(commandHandler: { _, _ in "1" }, isAllowedOrigin: { _ in true })
        bridge.register("shell.note") { payload in
            seen.begun.append(payload)
            return "{}"
        }
        let sent = (0..<200).map { "\($0)" }
        await withCheckedContinuation { (all: CheckedContinuation<Void, Never>) in
            for payload in sent {
                bridge.take(["v": 1, "cmd": "shell.note", "payload": payload]) { _, error in
                    #expect(error == nil)
                    seen.answered += 1
                    if seen.answered == sent.count { all.resume() }
                }
            }
        }
        #expect(seen.begun == sent)
    }
}
