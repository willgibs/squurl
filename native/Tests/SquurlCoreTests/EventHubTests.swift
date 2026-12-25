import Testing

@testable import SquurlCore

@Suite struct EventHubTests {
    static func all(_ listener: EventHub<Int>.Listener) async -> [Int] {
        var heard: [Int] = []
        for await n in listener.stream { heard.append(n) }
        return heard
    }

    @Test func everybodyHearsAllAndTheFirstWhatWasBefore() async {
        let hub = EventHub<Int>(limit: 8)
        hub.send(1)
        let (first, second) = (hub.listen(), hub.listen())
        hub.send(2)
        hub.send(3)
        hub.finish()
        hub.send(4)
        #expect(await Self.all(first) == [1, 2, 3])
        #expect(await Self.all(second) == [2, 3])
        #expect(await Self.all(hub.listen()) == [])
    }

    @Test func oneThatLeavesEndsNobodyElse() async {
        let hub = EventHub<Int>(limit: 8)
        let (leaves, stays) = (hub.listen(), hub.listen())
        let reading = Task { await Self.all(leaves) }
        reading.cancel()
        #expect(await reading.value == [])
        hub.send(1)
        hub.finish()
        #expect(await Self.all(stays) == [1])
    }

    @Test func aLossIsNotedForWhoeverHadIt() async {
        let hub = EventHub<Int>(limit: 2)
        let (slow, quick) = (hub.listen(), hub.listen())
        var taking = quick.stream.makeAsyncIterator()
        for n in 1...3 {
            hub.send(n)
            #expect(await taking.next() == n)
        }
        #expect(slow.drops.take())
        #expect(!quick.drops.take())
        hub.noteLoss()
        #expect(slow.drops.take() && quick.drops.take())
        hub.finish()
        #expect(await Self.all(slow) == [2, 3])
    }
}
