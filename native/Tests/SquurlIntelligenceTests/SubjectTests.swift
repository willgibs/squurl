import CoreGraphics
import Foundation
import ImageIO
import Testing

@testable import SquurlIntelligence

/// The way from a mask to a thing on a clear ground, on masks drawn here; Vision's own is asked once.
@Suite struct SubjectTests {
    /// `inside`: how far a point is inside the thing, in pixels.
    private func subject(_ side: Int = 200, _ inside: (Double, Double) -> Double) -> Subject? {
        var coverage: [Float] = []
        for y in 0..<side {
            for x in 0..<side {
                let depth = inside(Double(x) + 0.5, Double(y) + 0.5)
                coverage.append(Float(min(1, max(0, depth + 0.5))))
            }
        }
        return Subject(width: side, height: side, coverage: coverage)
    }

    private func area(_ ring: [CGPoint]) -> Double {
        abs(
            zip(ring, ring.dropFirst() + ring.prefix(1))
                .reduce(0) { $0 + $1.0.x * $1.1.y - $1.1.x * $1.0.y } / 2)
    }

    @Test func aRingHasTwoEdgesAndIsNamedByAPointOnIt() throws {
        let ring = try #require(
            subject { x, y in 25 - abs(hypot(x - 100, y - 100) - 55) })
        #expect(ring.outline.count == 2)
        #expect(abs(area(ring.outline[0]) - .pi * 0.16) < 0.003)
        #expect(abs(area(ring.outline[1]) - .pi * 0.0225) < 0.003)
        #expect(ring.isAt(ring.at))
        #expect(!ring.isAt(CGPoint(x: 0.5, y: 0.5)) && !ring.isAt(CGPoint(x: 0.02, y: 0.02)))
        #expect(abs(ring.box.minX - 0.1) < 0.02 && abs(ring.box.width - 0.8) < 0.03)
        // Few points where many would say no more.
        #expect(ring.outline[0].count < 120)
    }

    @Test func aThingTheEdgeCutsIsClosedThere() throws {
        let half = try #require(subject { x, y in min(60 - x, y - 40) })
        #expect(half.outline.count == 1 && half.box.minX == 0 && half.box.maxY == 1)
        #expect(abs(area(half.outline[0]) - 0.24) < 0.01)
    }

    @Test func crumbsAreSweptAndNothingAndAllAreNoThing() throws {
        let one = try #require(
            subject { x, y in max(50 - hypot(x - 80, y - 80), min(x, y) - 194) })
        #expect(one.outline.count == 1 && one.box.maxX < 0.7)
        #expect(!one.isAt(CGPoint(x: 0.98, y: 0.98)))
        #expect(subject { _, _ in -9 } == nil)
        #expect(subject { _, _ in 9 } == nil)
    }

    /// A disc with a hole of two pixels and one of ten, and one of two close to its edge.
    @Test func pinholesAreFilledAndHolesStay() throws {
        let disc = try #require(
            subject { x, y in
                min(
                    80 - hypot(x - 100, y - 100), hypot(x - 80, y - 100) - 2,
                    hypot(x - 130, y - 100) - 10, hypot(x - 100, y - 25) - 2)
            })
        #expect(disc.outline.count == 2)
        #expect(!disc.isAt(CGPoint(x: 0.65, y: 0.5)) && !disc.isAt(CGPoint(x: 0.5, y: 0.085)))
        let image = Fixtures.canvas(200, 200) { context in
            context.setFillColor(CGColor(red: 0.9, green: 0.2, blue: 0.1, alpha: 1))
            context.fill(CGRect(x: 0, y: 0, width: 200, height: 200))
        }
        let cut = try #require([disc].cut(from: image))
        let alpha = try #require(Pixels(cut)).alpha
        #expect(alpha.values[100 * 200 + 80] > 0.99 && alpha.values[25 * 200 + 100] > 0.9)
        #expect(alpha.values[100 * 200 + 130] < 0.01 && alpha.values[17 * 200 + 100] < 0.1)
    }

    /// The mask is coarse and a little off; the picture has a clean slanted edge. The cut goes along the
    /// picture's, and what was behind the thing does not shine through.
    @Test func theCutFollowsThePictureAndTakesNothingOfTheGround() throws {
        let side = 800
        let image = Fixtures.canvas(side, side) { context in
            context.setFillColor(CGColor(red: 0.1, green: 0.3, blue: 0.95, alpha: 1))
            context.fill(CGRect(x: 0, y: 0, width: side, height: side))
            context.setFillColor(CGColor(red: 0.9, green: 0.2, blue: 0.1, alpha: 1))
            context.addLines(between: [
                CGPoint(x: 200, y: 100), CGPoint(x: 640, y: 180), CGPoint(x: 560, y: 700),
                CGPoint(x: 140, y: 620),
            ])
            context.fillPath()
        }
        let steps = 400
        let source = try #require(Pixels(image, width: steps, height: steps))
        let red = source.color(0)
        let thing = try #require(
            Subject(
                width: steps, height: steps, coverage: red.values.map { $0 > 0.45 ? 1 : 0 }))
        let cut = try #require([thing].cut(from: image))
        let made = try #require(Pixels(cut))
        #expect(made.width == side && made.height == side)
        let (alpha, was) = (made.alpha, try #require(Pixels(image)).color(0))
        var (wrong, blue, soft) = (0, 0, 0)
        for at in 0..<side * side {
            let isThing = was.values[at] > 0.5
            if abs(alpha.values[at] - (isThing ? 1 : 0)) > 0.5 { wrong += 1 }
            let solid = alpha.values[at]
            if solid > 0.02, solid < 0.98 { soft += 1 }
            // Of the color multiplied with it, so that a pixel hardly there counts for little.
            if Float(made.bytes[at * 4 + 2]) / 255 > solid * 0.1 + 0.12 { blue += 1 }
        }
        // Its edge is some 1,900 pixels long, and a step of the mask two high.
        #expect(wrong < 500, "\(wrong) pixels on the wrong side")
        // Not one in ten along the edge has a breath of it.
        #expect(blue < 190, "\(blue) pixels have the ground's color")
        #expect(soft > 500, "the edge is hard")
    }

    /// What is on this Mac alone: a virtual one may have none of what Vision needs, and then answers
    /// nothing or fails.
    @Test func aKettleIsTakenOutOfItsPicture() async throws {
        let file = URL(filePath: #filePath).deletingLastPathComponent()
            .appending(path: "../../../apps/site/src/static/samples/full/prod-14.webp")
        let image = try ImageInput.read(file.standardizedFileURL, edge: 1536)
        guard let found = try? await VisionSubjectFinder().subjects(in: image), !found.isEmpty
        else { return }
        #expect(found.count == 1)
        // The kettle, and not the wall over it.
        #expect(found[0].isAt(CGPoint(x: 0.5, y: 0.6)) && !found[0].isAt(CGPoint(x: 0.5, y: 0.1)))
        // Nor what is seen through its handle.
        #expect(!found[0].isAt(CGPoint(x: 0.83, y: 0.5)))
        #expect(found.cut(from: image) != nil)
    }
}
