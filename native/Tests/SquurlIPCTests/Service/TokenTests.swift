import Foundation
import Testing

@testable import SquurlIPC

@Suite struct TokenTests {
    @Test func generatedTokensHaveTheDocumentedShape() throws {
        var seen = Set<String>()
        for _ in 0..<200 {
            let token = try ClientToken.generate()
            #expect(token.text.hasPrefix("sqt_"))
            #expect(token.text.utf8.count == 4 + 43)
            #expect(ClientToken(token.text) == token)
            #expect(seen.insert(token.text).inserted)
        }
    }

    @Test func tokensNeverPrint() throws {
        let token = try ClientToken.generate()
        #expect("\(token)" == "sqt_<redacted>")
        #expect(String(reflecting: token) == "sqt_<redacted>")
        #expect(!"\([token])".contains(token.text.dropFirst(4)))
    }

    @Test func parsingRefusesAnythingElse() throws {
        let good = try ClientToken.generate().text
        #expect(ClientToken(String(good.dropLast())) == nil)
        #expect(ClientToken(good + "A") == nil)
        #expect(ClientToken("sqx_" + good.dropFirst(4)) == nil)
        #expect(ClientToken(String(good.dropLast()) + "=") == nil)
        #expect(ClientToken(String(good.dropLast()) + "é") == nil)
        #expect(ClientToken("") == nil)
    }

    @Test func theHashIsLowercaseHexSHA256() throws {
        let token = try ClientToken.generate()
        #expect(ConstantTime.isSHA256Hex(token.sha256Hex))
        #expect(token.sha256Hex == ClientToken(token.text)?.sha256Hex)
        #expect(token.fileContents == Data((token.text + "\n").utf8))
    }

    @Test func constantTimeComparison() {
        #expect(ConstantTime.equal("abc", "abc"))
        #expect(!ConstantTime.equal("abc", "abd"))
        #expect(!ConstantTime.equal("abc", "ab"))
        #expect(!ConstantTime.equal("", "a"))
        #expect(ConstantTime.equal("", ""))
        // Lengths that differ by a multiple of 256 must not wrap to equal.
        #expect(!ConstantTime.equal(String(repeating: "a", count: 256), ""))
        #expect(!ConstantTime.isSHA256Hex(String(repeating: "A", count: 64)))
        #expect(ConstantTime.isSHA256Hex(String(repeating: "0", count: 64)))
    }
}
