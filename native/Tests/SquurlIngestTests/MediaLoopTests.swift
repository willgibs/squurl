import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers

@testable import SquurlIngest

/// How long what plays takes until it begins again: what a board's movie waits for.
@Suite struct MediaLoopTests {
    let scratch = try! Scratch()

    @Test func aVideoRunsAsLongAsItsPictures() async throws {
        let video = try await Fixtures.video(to: scratch.file("a.mp4"), seconds: 2)
        let seconds = try #require(await MediaLoop.seconds(of: video))
        #expect(abs(seconds - 2) < 0.11)
    }

    @Test func anAnimatedPictureRunsAsLongAsItsFrames() async throws {
        let gif = try Fixtures.animatedGIF(to: scratch.file("a.gif"), frames: 3)
        let seconds = try #require(await MediaLoop.seconds(of: gif))
        #expect(abs(seconds - 0.3) < 0.001)
        let (source, _) = try #require(MediaProbe.imageSource(gif))
        #expect(MediaLoop.ends(of: source).count == 3)
    }

    /// As a browser has it: one that asks for no time at all would be a flicker.
    @Test func aFrameWithoutATimeGetsATenthOfASecond() async throws {
        let url = scratch.file("hasty.gif")
        let one = try #require(
            CGImageSourceCreateWithURL(
                try Fixtures.animatedGIF(to: scratch.file("b.gif"), frames: 2) as CFURL, nil))
        let out = try #require(
            CGImageDestinationCreateWithURL(url as CFURL, UTType.gif.identifier as CFString, 2, nil)
        )
        for at in 0..<2 {
            let how = [kCGImagePropertyGIFDictionary: [kCGImagePropertyGIFDelayTime: 0.0]]
            CGImageDestinationAddImageFromSource(out, one, at, how as CFDictionary)
        }
        #expect(CGImageDestinationFinalize(out))
        #expect(await MediaLoop.seconds(of: url) == 0.2)
    }

    @Test func whatStandsOrCannotBePlayedHasNone() async throws {
        let still = try Fixtures.animatedGIF(to: scratch.file("one.gif"), frames: 1)
        #expect(await MediaLoop.seconds(of: still) == nil)
        #expect(await MediaLoop.seconds(of: scratch.file("nothing.mp4")) == nil)
        let video = try await Fixtures.video(to: scratch.file("whole.mp4"))
        let broken = scratch.file("broken.mp4")
        try Data(contentsOf: video).prefix(900).write(to: broken)
        #expect(await MediaLoop.seconds(of: broken) == nil)
        let page = try Fixtures.pdf(to: scratch.file("a.pdf"))
        #expect(await MediaLoop.seconds(of: page) == nil)
    }
}
