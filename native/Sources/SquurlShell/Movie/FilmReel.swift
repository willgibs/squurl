import AVFoundation
import CoreImage
import ImageIO
import SquurlIngest

/// The frames of something that plays, one after another and round again.
protocol FilmReel: AnyObject {
    /// The picture at that moment, upright; nil when it is the same as last time.
    func frame(at seconds: Double) throws -> CIImage?
}

enum FilmReels {
    enum Trouble: Error { case noPicture }

    static func open(_ file: URL) async throws -> any FilmReel {
        if let (source, _) = MediaProbe.imageSource(file) { return AnimatedReel(source) }
        return try await VideoReel(file)
    }
}

/// A video, read from its beginning to its end and then again.
final class VideoReel: FilmReel {
    private let asset: AVURLAsset
    private let track: AVAssetTrack
    private let start: Double
    private let length: Double
    private let upright: CGAffineTransform
    private var reader: AVAssetReader?
    private var output: AVAssetReaderTrackOutput?
    private var round = 0
    private var shown: CMSampleBuffer?
    private var next: CMSampleBuffer?

    init(_ file: URL) async throws {
        asset = MediaProbe.isolatedAsset(file)
        guard let track = try await asset.loadTracks(withMediaType: .video).first else {
            throw FilmReels.Trouble.noPicture
        }
        self.track = track
        let (range, turn) = try await track.load(.timeRange, .preferredTransform)
        (start, length) = (range.start.seconds, range.duration.seconds)
        upright = turn
        guard start.isFinite, length.isFinite, length > 0 else {
            throw FilmReels.Trouble.noPicture
        }
        try begin()
    }

    private func begin() throws {
        reader?.cancelReading()
        let reader = try AVAssetReader(asset: asset)
        let output = AVAssetReaderTrackOutput(
            track: track,
            outputSettings: [
                kCVPixelBufferPixelFormatTypeKey as String:
                    kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
                kCVPixelBufferMetalCompatibilityKey as String: true,
            ])
        output.alwaysCopiesSampleData = false
        reader.add(output)
        guard reader.startReading() else { throw reader.error ?? FilmReels.Trouble.noPicture }
        self.reader = reader
        self.output = output
        shown = nil
        next = take()
        guard next != nil else { throw reader.error ?? FilmReels.Trouble.noPicture }
    }

    private func take() -> CMSampleBuffer? {
        while let sample = output?.copyNextSampleBuffer() {
            if CMSampleBufferGetImageBuffer(sample) != nil { return sample }
        }
        return nil
    }

    func frame(at seconds: Double) throws -> CIImage? {
        let turn = Int(seconds / length)
        if turn != round {
            try begin()
            round = turn
        }
        let moment = start + seconds - Double(turn) * length + 0.001
        var isNew = false
        while let sample = next,
            shown == nil || CMSampleBufferGetPresentationTimeStamp(sample).seconds <= moment
        {
            shown = sample
            next = take()
            isNew = true
        }
        // One that breaks off in the middle stands as its picture from there on, as all of it would.
        if reader?.status == .failed { throw reader?.error ?? FilmReels.Trouble.noPicture }
        guard isNew, let buffer = shown.flatMap(CMSampleBufferGetImageBuffer) else { return nil }
        let image = CIImage(cvPixelBuffer: buffer, options: [.toneMapHDRtoSDR: true])
        guard !upright.isIdentity else { return image }
        // The film's turn counts from the top, Core Image from the bottom.
        let flip = CGAffineTransform(scaleX: 1, y: -1)
        let turned = image.transformed(by: flip.concatenating(upright).concatenating(flip))
        return turned.transformed(
            by: CGAffineTransform(translationX: -turned.extent.minX, y: -turned.extent.minY))
    }
}

/// A GIF, or another picture of several frames.
final class AnimatedReel: FilmReel {
    private let source: CGImageSource
    private let ends: [Double]
    private var shown = -1

    init(_ source: CGImageSource) {
        self.source = source
        ends = MediaLoop.ends(of: source)
    }

    func frame(at seconds: Double) throws -> CIImage? {
        let moment = seconds.truncatingRemainder(dividingBy: ends.last ?? 1)
        let at = ends.firstIndex { moment < $0 - 0.0005 } ?? ends.count - 1
        guard at != shown else { return nil }
        guard let image = CGImageSourceCreateImageAtIndex(source, at, nil) else {
            throw FilmReels.Trouble.noPicture
        }
        shown = at
        return CIImage(cgImage: image)
    }
}
