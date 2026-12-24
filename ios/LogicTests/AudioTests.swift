#if canImport(AVFoundation)
import AVFoundation
import XCTest

/// Joining, with real AAC and iPhone's own tools.
final class AudioTests: XCTestCase {
    private var folder: URL!

    override func setUp() async throws {
        folder = .scratch()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    /// A tone, encoded as the watch encodes speech.
    private func tone(_ seconds: Double, _ name: String) throws -> URL {
        let url = folder.appending(path: name)
        let format = AVAudioFormat(standardFormatWithSampleRate: 44_100, channels: 1)!
        let file = try AVAudioFile(forWriting: url, settings: [
            AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44_100, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 48_000,
        ])
        let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 44_100)!
        for second in 0..<Int(seconds) {
            buffer.frameLength = 44_100
            for i in 0..<44_100 { buffer.floatChannelData![0][i] = Float.random(in: -0.3...0.3) * sin(Float(second * 44_100 + i) * 0.05) }
            try file.write(from: buffer)
        }
        file.close()
        return url
    }

    func testThreePiecesBecomeOneFileOfTheirWholeLength() async throws {
        let made = try await AudioFile.join([tone(5, "0.aac"), tone(7, "1.aac"), tone(3, "2.aac")], in: folder)
        XCTAssertEqual(made.count, 1)
        XCTAssertEqual(made[0].mimeType, "audio/mp4")
        XCTAssertEqual(Double(made[0].durationMs), 15_000, accuracy: 300)
        let file = folder.appending(path: made[0].file)
        XCTAssertEqual(made[0].bytes, try AudioFile.size(file))
        let length = try await AVURLAsset(url: file).load(.duration).seconds
        XCTAssertEqual(length, 15, accuracy: 0.3)
        // Every second of it can be read back as sound.
        let sound = try AVAudioFile(forReading: file)
        XCTAssertEqual(Double(sound.length) / 44_100, 15, accuracy: 0.3)
        let buffer = AVAudioPCMBuffer(pcmFormat: sound.processingFormat, frameCapacity: AVAudioFrameCount(sound.length))!
        try sound.read(into: buffer)
        for second in 1..<14 { XCTAssertGreaterThan((0..<4410).map { abs(buffer.floatChannelData![0][second * 44_100 + $0]) }.max()!, 0.05, "silent at \(second) s") }
    }

    func testAPieceThatCannotBeReadIsAnError() async throws {
        let one = try tone(2, "0.aac")
        do { _ = try await AudioFile.join([one, folder.appending(path: "1.aac")], in: folder); XCTFail() } catch {}
    }

    func testSomethingThatIsNotSoundIsAnError() async throws {
        let junk = folder.appending(path: "0.aac")
        try Data(count: 50_000).write(to: junk)
        do { _ = try await AudioFile.join([junk], in: folder); XCTFail() } catch {}
    }

    func testAMeetingOfOverTwoHoursBecomesPartsTheServerTakes() async throws {
        let minute = try Data(contentsOf: tone(60, "minute.aac"))
        let long = folder.appending(path: "0.aac")
        let minutes = 44_000_000 / minute.count + 1
        try (0..<minutes).reduce(into: Data()) { d, _ in d += minute }.write(to: long)
        let made = try await AudioFile.join([long], in: folder)
        XCTAssertGreaterThan(made.count, 1)
        XCTAssertTrue(made.allSatisfy { $0.bytes < 50 * 1024 * 1024 })
        XCTAssertEqual(Double(made.reduce(0) { $0 + $1.durationMs }) / 60_000, Double(minutes), accuracy: 0.2)
    }
}
#endif
