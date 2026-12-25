import Foundation
import SquurlIngest
import SquurlModels
import Synchronization
import Testing

@testable import SquurlCore
@testable import SquurlStore

/// What a person has open is read next, and what comes in meanwhile goes on.
@Suite struct OpenedFirstTests {
    @Test func whatTheInspectorAsksAboutIsReadNextAndNoOtherQuestionMovesAnything() async throws {
        let analyzer = RecordingAnalyzer()
        let pause = PauseSwitch()
        pause.on.withLock { $0 = true }
        let h = try Harness(analysis: analysisConfiguration(analyzer, pause: pause))
        try await h.core.start()
        let (app, agent) = (try await h.session(), try await h.session(.agent))
        let ids = try await h.addPictures(6, app)
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(300)))
        // The last two: an agent's, and the app's own about one that Sort may show later.
        let asked: [(Session, [String: Any])] = [
            (app, ["id": ids[2]]), (agent, ["id": ids[0]]),
            (app, ["id": ids[1], "filter": ["picture": true]]),
        ]
        for (session, about) in asked {
            let answer = try await session.send("items.similar", about)
            #expect(answer.result["state"] as? String == "pending")
        }
        pause.on.withLock { $0 = false }
        #expect(try await h.waitUntilAnalysed())
        #expect(analyzer.order == [2, 5, 4, 3, 1, 0].map { ids[$0] })
        await h.core.stop()
    }

    /// Another one is opened while each is read. Those that wait have every second turn, newest first.
    @Test func whoLeafsThroughALibraryDoesNotHoldUpWhatComesIn() async throws {
        let toOpen = Mutex<[ItemID]>([])
        let core = Mutex<Core?>(nil)
        let analyzer = RecordingAnalyzer { _ in
            let next = toOpen.withLock { $0.isEmpty ? nil : $0.removeFirst() }
            if let next, let core = core.withLock({ $0 }) { await core.opened(next) }
            return .done(AnalysisResult(text: "", textMethod: "fake/v1"))
        }
        let pause = PauseSwitch()
        pause.on.withLock { $0 = true }
        let h = try Harness(analysis: analysisConfiguration(analyzer, pause: pause))
        try await h.core.start()
        let ids = try await h.addPictures(12, try await h.session())
        #expect(await h.core.waitUntilIngestIdle(timeout: .seconds(300)))
        core.withLock { $0 = h.core }
        defer { core.withLock { $0 = nil } }
        await h.core.opened(try #require(ItemID(ids[0])))
        toOpen.withLock { $0 = ids[1...6].compactMap { ItemID($0) } }
        pause.on.withLock { $0 = false }
        #expect(try await h.waitUntilAnalysed())
        // 1, 3 and 5 were left again before their turn, and wait with the others.
        #expect(analyzer.order == [0, 11, 2, 10, 4, 9, 6, 8, 7, 5, 3, 1].map { ids[$0] })
        #expect(analyzer.peak == 1)
        await h.core.stop()
    }
}
