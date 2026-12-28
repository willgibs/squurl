import AVFoundation
import CoreVideo
import SquurlCore
import VideoToolbox

/// The movie's file: H.264, which every chat plays, in the colors the page has. They are written as sRGB
/// and said to be: a player that goes by that shows them right, and so does one that takes the numbers
/// for the screen's own.
final class FilmWriter {
    private let writer: AVAssetWriter
    private let input: AVAssetWriterInput
    private let adaptor: AVAssetWriterInputPixelBufferAdaptor
    private let rate: CMTimeScale
    private var last: CVPixelBuffer?

    init(_ file: URL, width: Int, height: Int, rate: Int) throws {
        self.rate = CMTimeScale(rate)
        writer = try AVAssetWriter(outputURL: file, fileType: .mp4)
        // What says how it is laid out comes first, so that it begins to play while it still loads. Until
        // then the parts lie beside the file, where what a crash leaves is taken away.
        writer.shouldOptimizeForNetworkUse = true
        writer.directoryForTemporaryFiles = file.deletingLastPathComponent()
        var how: [String: Any] = [
            AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
            AVVideoExpectedSourceFrameRateKey: rate,
            AVVideoMaxKeyFrameIntervalDurationKey: 2,
        ]
        if Self.takesQuality(width, height) {
            // The same quality all along: what stands costs next to nothing.
            how[kVTCompressionPropertyKey_Quality as String] = 0.65
        } else {
            how[AVVideoAverageBitRateKey] = width * height * 4
        }
        input = AVAssetWriterInput(
            mediaType: .video,
            outputSettings: [
                AVVideoCodecKey: AVVideoCodecType.h264,
                AVVideoWidthKey: width, AVVideoHeightKey: height,
                AVVideoColorPropertiesKey: [
                    AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
                    AVVideoTransferFunctionKey: AVVideoTransferFunction_IEC_sRGB,
                    AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
                ],
                AVVideoCompressionPropertiesKey: how,
            ])
        input.expectsMediaDataInRealTime = false
        adaptor = AVAssetWriterInputPixelBufferAdaptor(
            assetWriterInput: input,
            sourcePixelBufferAttributes: [
                kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
                kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height,
                kCVPixelBufferMetalCompatibilityKey as String: true,
                kCVPixelBufferIOSurfacePropertiesKey as String: [String: Any](),
            ])
        writer.add(input)
        guard writer.startWriting() else { throw failure }
        writer.startSession(atSourceTime: .zero)
    }

    /// Whether this Mac's encoder can be asked for a quality. One in software may know only sizes.
    private static func takesQuality(_ width: Int, _ height: Int) -> Bool {
        var session: VTCompressionSession?
        VTCompressionSessionCreate(
            allocator: nil, width: Int32(width), height: Int32(height),
            codecType: kCMVideoCodecType_H264, encoderSpecification: nil,
            imageBufferAttributes: nil, compressedDataAllocator: nil, outputCallback: nil,
            refcon: nil, compressionSessionOut: &session)
        guard let session else { return false }
        defer { VTCompressionSessionInvalidate(session) }
        var known: CFDictionary?
        VTSessionCopySupportedPropertyDictionary(session, supportedPropertyDictionaryOut: &known)
        return (known as? [String: Any])?[kVTCompressionPropertyKey_Quality as String] != nil
    }

    private var failure: BoardArtistError { Self.trouble(writer.error as NSError?) }

    static func trouble(_ error: NSError?) -> BoardArtistError {
        let all = [error] + (error?.underlyingErrors ?? []).map { $0 as NSError }
        let isFull = all.contains {
            $0?.domain == AVFoundationErrorDomain && $0?.code == AVError.diskFull.rawValue
                || $0?.domain == NSPOSIXErrorDomain && $0?.code == Int(ENOSPC)
                || $0?.domain == NSCocoaErrorDomain
                    && $0?.code == CocoaError.fileWriteOutOfSpace.rawValue
        }
        return isFull ? .noRoom : .failed("not written: \(error.map(String.init) ?? "no reason")")
    }

    /// One to draw the next frame in.
    func buffer() throws -> CVPixelBuffer {
        var made: CVPixelBuffer?
        guard let pool = adaptor.pixelBufferPool else { throw failure }
        CVPixelBufferPoolCreatePixelBuffer(nil, pool, &made)
        guard let made else { throw BoardArtistError.failed("no memory for a frame") }
        for (key, value) in [
            (kCVImageBufferColorPrimariesKey, kCVImageBufferColorPrimaries_ITU_R_709_2),
            (kCVImageBufferTransferFunctionKey, kCVImageBufferTransferFunction_sRGB),
            (kCVImageBufferYCbCrMatrixKey, kCVImageBufferYCbCrMatrix_ITU_R_709_2),
        ] { CVBufferSetAttachment(made, key, value, .shouldPropagate) }
        return made
    }

    nonisolated(nonsending) func add(_ buffer: CVPixelBuffer, at frame: Int) async throws {
        while !input.isReadyForMoreMediaData {
            guard writer.status == .writing else { throw failure }
            try await Task.sleep(for: .milliseconds(1))
        }
        let time = CMTime(value: CMTimeValue(frame), timescale: rate)
        guard adaptor.append(buffer, withPresentationTime: time) else { throw failure }
        last = buffer
    }

    /// The same picture once more.
    nonisolated(nonsending) func again(at frame: Int) async throws {
        if let last { try await add(last, at: frame) }
    }

    nonisolated(nonsending) func finish() async throws {
        input.markAsFinished()
        await writer.finishWriting()
        guard writer.status == .completed else { throw failure }
    }

    /// Nothing of it stays.
    func cancel() { writer.cancelWriting() }
}

extension String {
    fileprivate init(_ error: NSError) { self = "\(error.domain) \(error.code)" }
}
