import Foundation
import SquurlIPC
import Testing

@testable import SquurlShell

private func pairs(_ batch: String?) throws -> [[String]] {
    let text = try #require(batch)
    return try #require(try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [[String]])
}

private let core = CoreConnection.eventName
private let notice = [BridgeEventQueue.missedEvent, "null"]

/// While the window cannot be seen no frame comes, so events wait in the queue; past its bound
/// the core's events give way to one `core.reconnected`, first, and the page reads again.
@Suite struct BridgeEventQueueUnseenTests {
    /// The default bound, as main has it: one event too many must not be lost silently.
    @Test func oneCoreEventPastTheDefaultBoundSendsTheNoticeFirst() throws {
        var queue = BridgeEventQueue()
        for i in 0...BridgeEventQueue.maxPending { queue.append(core, payload: "\(i)") }
        let batch = try pairs(queue.drain())
        #expect(batch == [notice])
        #expect(queue.dropped == BridgeEventQueue.maxPending + 1)
        #expect(queue.drain() == nil)
    }

    @Test func pastTheBoundOtherEventsAreKeptInOrderAfterTheOneNotice() throws {
        var queue = BridgeEventQueue(limit: 3)
        queue.append("shell.settings", payload: "null")
        for i in 0..<5 { queue.append(core, payload: "\(i)") }
        queue.append("shell.filesOpened", payload: "null")
        // Later core events are covered by the page's reading again: not kept either.
        queue.append(core, payload: "late")
        let batch = try pairs(queue.drain())
        #expect(batch == [notice, ["shell.settings", "null"], ["shell.filesOpened", "null"]])
        #expect(queue.dropped == 6)
        // The next batch is ordinary again.
        queue.append(core, payload: "next")
        #expect(try pairs(queue.drain()) == [[core, "next"]])
    }

    @Test func nothingLostMeansNoNotice() throws {
        var queue = BridgeEventQueue(limit: 3)
        for i in 0..<3 { queue.append(core, payload: "\(i)") }
        #expect(try pairs(queue.drain()) == [[core, "0"], [core, "1"], [core, "2"]])
        #expect(queue.dropped == 0)
    }

    @Test func exactlyTheDefaultBoundKeepsEveryEventAndSendsNoNotice() throws {
        var queue = BridgeEventQueue()
        for i in 0..<BridgeEventQueue.maxPending { queue.append(core, payload: "\(i)") }
        let batch = try pairs(queue.drain())
        #expect(batch.count == BridgeEventQueue.maxPending)
        #expect(batch.first == [core, "0"])
        #expect(!batch.contains(notice))
        #expect(queue.dropped == 0)
    }

    @Test func twoLossesBeforeOneDeliveryMeanOneNotice() throws {
        var queue = BridgeEventQueue(limit: 2)
        for i in 0..<3 { queue.append(core, payload: "\(i)") }
        queue.append("shell.settings", payload: "null")
        for i in 3..<9 { queue.append(core, payload: "\(i)") }
        #expect(try pairs(queue.drain()) == [notice, ["shell.settings", "null"]])
        #expect(queue.drain() == nil)
    }

    /// Seen, then unseen again quickly: each loss has its own one notice, and core events between
    /// the two are delivered as usual.
    @Test func aLossAfterTheNoticeWasSentIsToldAgainOnce() throws {
        var queue = BridgeEventQueue(limit: 2)
        for i in 0..<3 { queue.append(core, payload: "\(i)") }
        #expect(try pairs(queue.drain()) == [notice])
        queue.append(core, payload: "seen")
        #expect(try pairs(queue.drain()) == [[core, "seen"]])
        for i in 0..<3 { queue.append(core, payload: "again \(i)") }
        #expect(try pairs(queue.drain()) == [notice])
    }

    @Test func otherEventsAlonePastTheBoundDropTheOldest() throws {
        var queue = BridgeEventQueue(limit: 2)
        for i in 0..<4 { queue.append("shell.smoke", payload: "\(i)") }
        #expect(try pairs(queue.drain()) == [["shell.smoke", "2"], ["shell.smoke", "3"]])
        #expect(queue.dropped == 2)
    }
}

/// The bridge with its frames held back, as while the window cannot be seen.
@MainActor final class HeldFrames {
    var asked = 0
    var batches: [String] = []
    /// When false, a delivered batch is not acknowledged (a page still busy with it) until
    /// `release()`.
    var acknowledge = true
    private var held: [@MainActor () -> Void] = []

    func attach(to bridge: ShellBridge) {
        bridge.requestFrames = { [unowned self] in asked += 1 }
        bridge.deliver = { [unowned self] batch, done in
            batches.append(batch)
            if acknowledge { done() } else { held.append(done) }
        }
    }

    /// The page takes the batches it was given.
    func release() {
        for done in held { done() }
        held.removeAll()
    }
}

@MainActor @Suite struct BridgeHeldFramesTests {
    func bridge() -> ShellBridge {
        ShellBridge(commandHandler: { _, _ in "null" }, isAllowedOrigin: { _ in true })
    }

    @Test func eventsWaitForAFrameThenArriveInOrder() throws {
        let bridge = bridge()
        let frames = HeldFrames()
        frames.attach(to: bridge)
        bridge.emit(core, payload: "1")
        bridge.emit("shell.settings")
        bridge.emit(core, payload: "2")
        #expect(frames.batches.isEmpty)
        #expect(frames.asked == 3)
        #expect(bridge.deliverNextBatch())
        #expect(
            try pairs(frames.batches.last) == [
                [core, "1"], ["shell.settings", "null"], [core, "2"],
            ])
        #expect(!bridge.deliverNextBatch())
    }

    @Test func afterALossTheNoticeComesFirstAndOnce() throws {
        let bridge = bridge()
        let frames = HeldFrames()
        frames.attach(to: bridge)
        bridge.eventLimit = 4
        for i in 0..<9 { bridge.emit(core, payload: "\(i)") }
        bridge.emit("shell.filesOpened")
        #expect(bridge.deliverNextBatch())
        #expect(try pairs(frames.batches.last) == [notice, ["shell.filesOpened", "null"]])
        bridge.emit(core, payload: "after")
        #expect(bridge.deliverNextBatch())
        #expect(try pairs(frames.batches.last) == [[core, "after"]])
        #expect(frames.batches.count == 2)
    }

    /// One batch in flight: while the page has not taken it, the next waits (and is bounded).
    @Test func aBatchStillInFlightHoldsTheNext() throws {
        let bridge = bridge()
        let frames = HeldFrames()
        frames.attach(to: bridge)
        frames.acknowledge = false
        bridge.emit(core, payload: "1")
        #expect(bridge.deliverNextBatch())
        bridge.emit(core, payload: "2")
        #expect(bridge.deliverNextBatch())
        #expect(frames.batches.count == 1)
    }

    /// A loss while a batch is still with the page: that batch is unchanged, and the next one,
    /// once the page has taken it, starts with the one notice.
    @Test func aLossWhileABatchIsInFlightIsToldInTheNextBatch() throws {
        let bridge = bridge()
        let frames = HeldFrames()
        frames.attach(to: bridge)
        frames.acknowledge = false
        bridge.eventLimit = 2
        bridge.emit(core, payload: "1")
        #expect(bridge.deliverNextBatch())
        for i in 2..<6 { bridge.emit(core, payload: "\(i)") }
        bridge.emit("shell.settings")
        #expect(bridge.deliverNextBatch())
        #expect(frames.batches.count == 1)
        frames.release()
        frames.acknowledge = true
        #expect(bridge.deliverNextBatch())
        #expect(try pairs(frames.batches.first) == [[core, "1"]])
        #expect(try pairs(frames.batches.last) == [notice, ["shell.settings", "null"]])
        #expect(!bridge.deliverNextBatch())
    }
}

/// Decision 5: the socket does not depend on the page. With the page's frames held back and its
/// queue past the bound, a client paired before is answered on every call, and the page, when
/// frames come again, is told first that it missed some.
@Suite(.serialized) struct ServedWhileUnseenTests {
    @MainActor @Test func aPairedClientIsServedWhileThePageGetsNoFrames() async throws {
        let root = try AppServiceTests.folder()
        defer { try? FileManager.default.removeItem(at: root) }
        let library = try await LibraryHost.open(at: root.appending(path: "T.squurllibrary"))
        let paths = ServicePaths.temporary(in: root, bundle: root.appending(path: "Squurl.app"))
        let service = try await AppService(
            library: library, paths: paths, developmentExtension: false)
        let connection = CoreConnection(
            session: Task { try await library.openAppSession() }, service: Task { service })
        let bridge = ShellBridge(
            commandHandler: CoreConnection.commandHandler(connection),
            isAllowedOrigin: { _ in true })
        let frames = HeldFrames()
        frames.attach(to: bridge)
        bridge.eventLimit = 8
        let forwarder = connection.forwardEvents(to: bridge)
        defer { forwarder.cancel() }

        // Paired while the page can be seen: the request is answered from clients.list.
        let connecting = Task { () -> SocketClient? in
            let pair = Data(
                #"{"control":"pair","kind":"cli","label":"t-cli","name":"T","scopes":["read","add"]}"#
                    .utf8)
            return try? await SocketClient.connect(
                location: paths.socket, hello: SocketHello(kind: .cli, label: "t-cli", name: "T"),
                timeout: .seconds(10), pair: pair, pairingTimeout: .seconds(20))
        }
        var requestId: String?
        for _ in 0..<400 where requestId == nil {
            let list = try json(
                await connection.handle(#"{"v":1,"id":"l","command":"clients.list","params":{}}"#))
            let pending = (list["result"] as? [String: Any])?["pending"] as? [[String: Any]]
            requestId = pending?.first?["requestId"] as? String
            if requestId == nil { try await Task.sleep(for: .milliseconds(25)) }
        }
        let id = try #require(requestId)
        _ = await connection.handle(
            #"{"v":1,"id":"a","command":"clients.answerPairing","params":{"requestId":"\#(id)","allow":true}}"#
        )
        let client = try #require(await connecting.value)
        defer { client.close() }
        while bridge.deliverNextBatch() {}
        let seen = frames.batches.count

        // The window cannot be seen: no frame comes. Every call is still answered.
        for i in 0..<12 {
            let reply = try AppServiceTests.object(
                try await client.request(
                    Data(
                        #"{"v":1,"id":"n-\#(i)","command":"items.add","params":{"inputs":[{"kind":"note","text":"note \#(i)"}]}}"#
                            .utf8)))
            #expect(reply["status"] as? String == "ok")
        }
        let query = try AppServiceTests.object(
            try await client.request(
                Data(#"{"v":1,"id":"q","command":"items.query","params":{}}"#.utf8)))
        #expect((query["result"] as? [String: Any])?["total"] as? Int == 12)
        #expect(frames.batches.count == seen)

        // The window is seen again: the first event is the notice, once.
        for _ in 0..<500 where !bridge.hasMissedEvents {
            try await Task.sleep(for: .milliseconds(10))
        }
        #expect(bridge.deliverNextBatch())
        let batch = try pairs(frames.batches.last)
        #expect(batch.first == notice)
        #expect(batch.filter { $0 == notice }.count == 1)

        await service.stop()
        await library.close()
    }
}
