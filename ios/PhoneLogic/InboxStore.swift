import CryptoKit
import Foundation

/// A watch recording as the iPhone puts it together and sends it.
struct Incoming: Codable, Equatable {
    /// One file for the server.
    struct Part: Codable, Equatable {
        var id: String
        var file: String
        var mimeType: String
        var bytes: Int
        var durationMs: Int
        var uploaded = false
        /// When the sign-in that its latest upload carries runs out.
        var signedUntil: Date?
        /// Its row was seen on the server.
        var saved = false
    }

    var id: String
    var startedAt: Date?
    var timeZone: String?
    /// Known once the watch has said that the recording is over.
    var pieces: [Piece]?
    var have: Set<Stretch> = []
    /// Set once every piece has arrived whole and they are joined.
    var parts: [Part]?
    /// Why it stands still, in words for the owner.
    var problem: String?

    var missing: [Stretch] { Stretch.all(in: pieces ?? []).filter { !have.contains($0) } }

    /// A later part's id follows from the recording's, so sending it twice can never make a second conversation.
    static func partId(_ id: String, _ number: Int) -> String {
        guard number > 1 else { return id }
        var b = Array(SHA256.hash(data: Data("\(id) part \(number)".utf8)).prefix(16))
        (b[6], b[8]) = (b[6] & 0x0F | 0x80, b[8] & 0x3F | 0x80)
        let hex = b.map { String($0 >> 4, radix: 16) + String($0 & 15, radix: 16) }
        return [hex[0..<4], hex[4..<6], hex[6..<8], hex[8..<10], hex[10..<16]].map { $0.joined() }.joined(separator: "-")
    }
}

/// One folder for each recording, apart from the iPhone's own (RecordingStore), which the web page collects.
struct InboxStore: Sendable {
    let root: URL
    init(root: URL = URL.applicationSupportDirectory.appending(path: "WatchInbox")) { self.root = root }

    private var settledFile: URL { root.appending(path: "settled.json") }
    func folder(_ id: String) -> URL { root.appending(path: id) }
    func piece(_ id: String, _ n: Int) -> URL { folder(id).appending(path: "\(n).aac") }

    func load(_ id: String) -> Incoming? {
        (try? Data(contentsOf: folder(id).appending(path: "inbox.json"))).flatMap { try? JSONDecoder().decode(Incoming.self, from: $0) }
    }

    func save(_ r: Incoming) throws {
        try FileManager.default.createDirectory(at: folder(r.id), withIntermediateDirectories: true)
        try JSONEncoder().encode(r).write(to: folder(r.id).appending(path: "inbox.json"), options: .atomic)
    }

    /// Oldest first. One that the watch is still recording has no start yet, and comes last.
    func all() -> [Incoming] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []
        return names.compactMap(load).sorted { ($0.startedAt ?? .distantFuture) < ($1.startedAt ?? .distantFuture) }
    }

    /// Puts a stretch in its place. The same one twice changes nothing.
    func write(_ file: URL, _ id: String, _ stretch: Stretch) throws {
        let data = try Data(contentsOf: file)
        guard data.count == stretch.bytes else { throw CocoaError(.fileReadCorruptFile) }
        try FileManager.default.createDirectory(at: folder(id), withIntermediateDirectories: true)
        let whole = piece(id, stretch.piece)
        if !FileManager.default.fileExists(atPath: whole.path) { try Data().write(to: whole) }
        let out = try FileHandle(forWritingTo: whole)
        defer { try? out.close() }
        try out.seek(toOffset: UInt64(stretch.offset))
        try out.write(contentsOf: data)
    }

    // MARK: Just arrived

    /// The watch counts something as delivered as soon as this app has been handed it, so it is put on disk right then.
    /// What is left here when the app is closed is dealt with the next time.
    private var arrivals: URL { root.appending(path: "Arrived") }
    func keep(_ message: WatchMessage, _ file: URL? = nil) throws {
        try FileManager.default.createDirectory(at: arrivals, withIntermediateDirectories: true)
        let place = arrivals.appending(path: String(format: "%017.6f-", Date().timeIntervalSince1970) + UUID().uuidString)
        if let file { try FileManager.default.moveItem(at: file, to: place.appendingPathExtension("sound")) }
        try JSONEncoder().encode(message).write(to: place.appendingPathExtension("json"), options: .atomic)
    }
    /// In the order in which they came.
    func arrived() -> [URL] {
        ((try? FileManager.default.contentsOfDirectory(atPath: arrivals.path)) ?? []).filter { $0.hasSuffix(".json") }.sorted().map { arrivals.appending(path: $0) }
    }

    func remove(_ id: String) { try? FileManager.default.removeItem(at: folder(id)) }

    /// Recordings that are over and done with here: on the server, or deleted by the owner. Kept for 90 days, so that
    /// an answer that got lost can be given again and a late stretch is not taken for a new recording.
    func isSettled(_ id: String) -> Bool { settled()[id] != nil }
    func settle(_ id: String, now: Date = Date()) throws {
        var all = settled().filter { now.timeIntervalSince($0.value) < 90 * 86_400 }
        all[id] = now
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        try JSONEncoder().encode(all).write(to: settledFile, options: .atomic)
    }
    private func settled() -> [String: Date] {
        (try? Data(contentsOf: settledFile)).flatMap { try? JSONDecoder().decode([String: Date].self, from: $0) } ?? [:]
    }
}
