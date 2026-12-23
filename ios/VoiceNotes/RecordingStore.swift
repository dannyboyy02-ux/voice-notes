import AVFoundation

/// A recording as it is kept on the phone until the web app has taken it over.
struct Recording: Codable {
    enum End: String, Codable { case stopped, quiet, interrupted }
    struct Part: Codable {
        var id: String
        var file: String
        var mimeType: String
        var bytes: Int
        var durationMs: Int
    }

    var id = UUID().uuidString.lowercased()
    var startedAt = Date()
    var timeZone = TimeZone.current.identifier
    /// Minutes of silence after which it ends by itself, in milliseconds. 0 means never.
    var quietMs: Double = 0
    var paused = false
    /// Recorded in the pieces already closed.
    var elapsed: TimeInterval = 0
    /// Every pause ends one piece and every resume starts the next, so what was said is safe on the phone.
    var pieces = 0
    var end: End?
    var parts: [Part] = []
}

/// One folder for each recording: its pieces, then the finished audio, and a note of where things stand.
enum RecordingStore {
    private static let root = URL.applicationSupportDirectory.appending(path: "Recordings")
    /// The server takes files of up to 50 MB.
    private static let largestPart = 40 * 1024 * 1024

    static func folder(_ id: String) -> URL { root.appending(path: id) }
    static func piece(_ r: Recording, _ n: Int) -> URL { folder(r.id).appending(path: "\(n).aac") }

    static func save(_ r: Recording) throws {
        try FileManager.default.createDirectory(at: folder(r.id), withIntermediateDirectories: true)
        try JSONEncoder().encode(r).write(to: folder(r.id).appending(path: "recording.json"), options: .atomic)
    }

    static func all() -> [Recording] {
        let folders = (try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? []
        return folders.compactMap { folder in
            (try? Data(contentsOf: folder.appending(path: "recording.json"))).flatMap { try? JSONDecoder().decode(Recording.self, from: $0) }
        }.sorted { $0.startedAt < $1.startedAt }
    }

    static func remove(_ id: String) {
        guard UUID(uuidString: id) != nil else { return }
        try? FileManager.default.removeItem(at: folder(id))
    }

    static func read(_ id: String, part: Int, from offset: Int, count: Int) throws -> Data {
        guard let r = all().first(where: { $0.id == id }), r.parts.indices.contains(part) else { throw CocoaError(.fileNoSuchFile) }
        let file = try FileHandle(forReadingFrom: folder(id).appending(path: r.parts[part].file))
        defer { try? file.close() }
        try file.seek(toOffset: UInt64(max(0, offset)))
        return try file.read(upToCount: count) ?? Data()
    }

    /// Joins the pieces and puts them, sound untouched, into files that show their length and can be skipped through.
    static func close(_ recording: Recording, end: Recording.End) async throws -> Recording {
        var r = recording
        let whole = folder(r.id).appending(path: "whole.aac")
        try Data().write(to: whole)
        let out = try FileHandle(forWritingTo: whole)
        for n in 0..<max(0, r.pieces) {
            // Pieces are plain AAC frames one after another, so joining the files joins the sound.
            if let data = try? Data(contentsOf: piece(r, n), options: .mappedIfSafe) { try out.write(contentsOf: data) }
        }
        try out.close()
        let bytes = try size(whole)
        r.parts = []
        if bytes > 0 {
            let asset = AVURLAsset(url: whole, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
            do {
                let length = try await asset.load(.duration)
                let count = bytes / largestPart + 1
                for n in 0..<count {
                    let from = CMTimeMultiplyByRatio(length, multiplier: Int32(n), divisor: Int32(count))
                    let to = CMTimeMultiplyByRatio(length, multiplier: Int32(n + 1), divisor: Int32(count))
                    let name = "part\(n + 1).m4a"
                    let file = folder(r.id).appending(path: name)
                    try? FileManager.default.removeItem(at: file)
                    guard let export = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetPassthrough) else { throw CocoaError(.featureUnsupported) }
                    export.timeRange = CMTimeRange(start: from, end: to)
                    try await export.export(to: file, as: .m4a)
                    r.parts.append(.init(id: n == 0 ? r.id : UUID().uuidString.lowercased(), file: name, mimeType: "audio/mp4", bytes: try size(file), durationMs: Int((to - from).seconds * 1000)))
                }
            } catch {
                // Still the same recording, only without a table of contents. The server reads it as it is.
                r.parts = [.init(id: r.id, file: "whole.aac", mimeType: "audio/aac", bytes: bytes, durationMs: Int(r.elapsed * 1000))]
            }
        }
        r.end = end
        try save(r)
        for n in 0..<max(0, r.pieces) { try? FileManager.default.removeItem(at: piece(r, n)) }
        if r.parts.first?.file != "whole.aac" { try? FileManager.default.removeItem(at: whole) }
        return r
    }

    private static func size(_ file: URL) throws -> Int { try FileManager.default.attributesOfItem(atPath: file.path)[.size] as? Int ?? 0 }
}
