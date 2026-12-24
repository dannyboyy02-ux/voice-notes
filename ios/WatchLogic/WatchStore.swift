import Foundation

/// A recording as the watch keeps it until the server has it.
struct WatchRecording: Codable, Equatable, Identifiable {
    var id = UUID().uuidString.lowercased()
    var startedAt = Date()
    var timeZone = TimeZone.current.identifier
    var paused = false
    /// Recorded in the pieces already closed. After a crash the last piece is missing from it.
    var elapsed: TimeInterval = 0
    var pieces = 0
    var finishedAt: Date?
}

/// How far the sending of a recording has got. Kept apart from the recording, which the recorder writes meanwhile.
struct Sending: Codable, Equatable {
    /// Handed over for sending so far, in bytes, for each piece.
    var queued: [Int] = []
    var pieces: [Piece]?
    var announced = false
    var onPhone = false
    /// How often the iPhone has asked for something again.
    var rounds = 0
}

/// One folder for each recording. The sound is written straight into it, so a crash loses nothing already said.
struct WatchStore: Sendable {
    /// Under about two seconds of sound, a recording the owner stopped at once was a stray tap.
    static let strayTapBytes = 12 * 1024

    let root: URL
    init(root: URL = URL.applicationSupportDirectory.appending(path: "Recordings")) { self.root = root }

    func folder(_ id: String) -> URL { root.appending(path: id) }
    func piece(_ id: String, _ n: Int) -> URL { folder(id).appending(path: "\(n).aac") }

    func save(_ r: WatchRecording) throws { try write(r, folder(r.id), "recording.json") }
    func save(_ s: Sending, for id: String) throws {
        // A recording deleted a moment ago must not come back as an empty folder.
        guard exists(id) else { return }
        try write(s, folder(id), "sending.json")
    }
    func recording(_ id: String) -> WatchRecording? { read(folder(id), "recording.json") }
    func sending(_ id: String) -> Sending { read(folder(id), "sending.json") ?? Sending() }
    func exists(_ id: String) -> Bool { FileManager.default.fileExists(atPath: folder(id).appending(path: "recording.json").path) }

    /// Oldest first.
    func all() -> [WatchRecording] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
        return names.compactMap(recording).sorted { $0.startedAt < $1.startedAt }
    }

    func bytes(_ id: String, _ n: Int) -> Int {
        (try? FileManager.default.attributesOfItem(atPath: piece(id, n).path)[.size] as? Int) ?? 0
    }
    func bytes(_ r: WatchRecording) -> Int { (0..<r.pieces).reduce(0) { $0 + bytes(r.id, $1) } }

    func remove(_ id: String) {
        guard UUID(uuidString: id) != nil else { return }
        try? FileManager.default.removeItem(at: folder(id))
    }

    /// What was open when the app was closed. Paused, it can still be gone on with. Otherwise it ended there and then,
    /// and is kept whatever length was noted: that is only known once a piece is closed.
    func recover(now: Date = Date()) -> WatchRecording? {
        var open: WatchRecording?
        for var r in all() where r.finishedAt == nil {
            if r.paused, open == nil { open = r; continue }
            guard bytes(r) > 0 else { remove(r.id); continue }
            r.finishedAt = now
            try? save(r)
        }
        return open
    }

    private func write(_ value: some Encodable, _ folder: URL, _ name: String) throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try JSONEncoder().encode(value).write(to: folder.appending(path: name), options: .atomic)
    }
    private func read<T: Decodable>(_ folder: URL, _ name: String) -> T? {
        (try? Data(contentsOf: folder.appending(path: name))).flatMap { try? JSONDecoder().decode(T.self, from: $0) }
    }
}
