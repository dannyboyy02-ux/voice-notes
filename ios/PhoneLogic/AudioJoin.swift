import AVFoundation

/// Puts AAC, sound untouched, into files that show their length and can be skipped through.
enum AudioFile {
    /// The server takes files of up to 50 MB.
    static let largest = 40 * 1024 * 1024

    static func m4a(from whole: URL, in folder: URL) async throws -> [Joined] {
        let asset = AVURLAsset(url: whole, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        let length = try await asset.load(.duration)
        let count = try size(whole) / largest + 1
        var made: [Joined] = []
        for n in 0..<count {
            let from = CMTimeMultiplyByRatio(length, multiplier: Int32(n), divisor: Int32(count))
            let to = CMTimeMultiplyByRatio(length, multiplier: Int32(n + 1), divisor: Int32(count))
            let name = "part\(n + 1).m4a"
            let file = folder.appending(path: name)
            try? FileManager.default.removeItem(at: file)
            guard let export = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetPassthrough) else { throw CocoaError(.featureUnsupported) }
            export.timeRange = CMTimeRange(start: from, end: to)
            try await export.export(to: file, as: .m4a)
            made.append(Joined(file: name, mimeType: "audio/mp4", bytes: try size(file), durationMs: Int((to - from).seconds * 1000)))
        }
        return made
    }

    static func size(_ file: URL) throws -> Int { try FileManager.default.attributesOfItem(atPath: file.path)[.size] as? Int ?? 0 }

    /// Joins the pieces of a watch recording. A piece that cannot be read is an error here, never left out: the
    /// watch deletes its copy once this has been sent.
    static func join(_ pieces: [URL], in folder: URL) async throws -> [Joined] {
        let whole = folder.appending(path: "whole.aac")
        try Data().write(to: whole)
        let out = try FileHandle(forWritingTo: whole)
        // Pieces are plain AAC frames one after another, so joining the files joins the sound.
        do {
            for piece in pieces { try out.write(contentsOf: Data(contentsOf: piece, options: .mappedIfSafe)) }
            try out.close()
        } catch {
            try? out.close()
            throw error
        }
        let sound = try Data(contentsOf: whole, options: .mappedIfSafe)
        let plain = Adts.stretches(of: sound, largest: largest)
        let length = plain.reduce(0) { $0 + $1.milliseconds }
        guard length > 0 else { throw CocoaError(.fileReadCorruptFile) }
        if let made = try? await m4a(from: whole, in: folder), abs(made.reduce(0) { $0 + $1.durationMs } - length) < 1000 {
            try? FileManager.default.removeItem(at: whole)
            return made
        }
        // iPhone could not, or not with all of the sound. The server reads the AAC as it is.
        return try plain.enumerated().map { n, stretch in
            let name = "part\(n + 1).aac"
            try sound[stretch.bytes].write(to: folder.appending(path: name))
            return Joined(file: name, mimeType: "audio/aac", bytes: stretch.bytes.count, durationMs: stretch.milliseconds)
        }
    }
}
