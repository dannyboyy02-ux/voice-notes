import Foundation

/// The way to the iPhone. PhoneLink is the real one.
protocol PhoneChannel: Sendable {
    var isOpen: Bool { get }
    /// Stretches handed over and not yet across.
    var underway: [WatchMessage] { get }
    func send(_ message: WatchMessage)
    func send(_ file: URL, _ message: WatchMessage)
}

/// Sends recordings to the iPhone, and deletes one only when the iPhone says that the server has it.
actor Outbox {
    private let store: WatchStore
    private let channel: PhoneChannel
    private static let rounds = 5
    private var copies: URL { store.root.appending(path: "Sending") }

    init(store: WatchStore, channel: PhoneChannel) {
        self.store = store
        self.channel = channel
    }

    /// Hands over whatever has not been yet. While recording, that is each full stretch as it is written, so that
    /// most of a long meeting is across by the time it ends. Safe to call at any time.
    func flush() {
        guard channel.isOpen else { return }
        for r in store.all() { try? flush(r) }
    }

    /// Asks after every finished recording that is still here with nothing more on its way.
    func ask() {
        guard channel.isOpen else { return }
        let busy = underwayIds()
        let ids = store.all().filter { $0.finishedAt != nil && !busy.contains($0.id) && store.sending($0.id).announced }.map(\.id)
        if !ids.isEmpty { channel.send(.waiting(ids)) }
    }

    /// A transfer is over, well or badly. What did not arrive is asked for again by the iPhone.
    func transferred(_ file: URL, _ message: WatchMessage?) {
        try? FileManager.default.removeItem(at: file)
        guard case .chunk(let id, _) = message, !underwayIds().contains(id) else { return }
        let s = store.sending(id)
        // After a few rounds of sending again something is wrong that more sending will not cure, such as a full iPhone.
        // Then it is tried once each time this app is opened.
        if s.announced, s.rounds < Self.rounds { channel.send(.waiting([id])) }
    }

    func hear(_ message: PhoneMessage) {
        switch message {
        case .confirmed(let id):
            if store.recording(id)?.finishedAt != nil { store.remove(id) }
        case .received(let id):
            var s = store.sending(id)
            guard s.pieces != nil, !s.onPhone else { return }
            s.onPhone = true
            try? store.save(s, for: id)
        case .resend(let id, let stretches):
            guard let r = store.recording(id), r.finishedAt != nil else { return }
            resend(r, stretches)
        }
    }

    /// The owner deletes a recording on the watch.
    func discard(_ id: String) {
        store.remove(id)
        channel.send(.discarded(id))
    }

    /// Copies left behind when the app was closed in the middle of sending.
    func tidy() {
        guard channel.isOpen, underwayIds().isEmpty else { return }
        try? FileManager.default.removeItem(at: copies)
    }

    private func underwayIds() -> Set<String> {
        Set(channel.underway.compactMap { if case .chunk(let id, _) = $0 { id } else { nil } })
    }

    private func flush(_ r: WatchRecording) throws {
        var s = store.sending(r.id)
        guard !s.announced else { return }
        let finished = r.finishedAt != nil
        s.queued += Array(repeating: 0, count: max(0, r.pieces - s.queued.count))
        for n in 0..<r.pieces {
            let size = store.bytes(r.id, n)
            // The piece being written gives only full stretches, so that stretches always begin at the same places.
            let ready = finished || n < r.pieces - 1 ? size : size / Stretch.size * Stretch.size
            while s.queued[n] < ready {
                let stretch = Stretch(piece: n, offset: s.queued[n], bytes: min(Stretch.size, ready - s.queued[n]))
                try send(r.id, stretch)
                s.queued[n] += stretch.bytes
                try store.save(s, for: r.id)
            }
        }
        guard finished else { return }
        if s.pieces == nil {
            s.pieces = try (0..<r.pieces).map { try Piece(bytes: store.bytes(r.id, $0), sha256: Fingerprint.of(store.piece(r.id, $0))) }
        }
        announce(r, s.pieces ?? [])
        s.announced = true
        try store.save(s, for: r.id)
    }

    private func announce(_ r: WatchRecording, _ pieces: [Piece]) {
        channel.send(.finished(id: r.id, startedAt: r.startedAt, timeZone: r.timeZone, pieces: pieces))
    }

    private func resend(_ r: WatchRecording, _ stretches: [Stretch]) {
        var s = store.sending(r.id)
        guard channel.isOpen, let pieces = s.pieces else { return }
        s.onPhone = false
        if !stretches.isEmpty { s.rounds += 1 }
        try? store.save(s, for: r.id)
        let underway = channel.underway
        guard !stretches.isEmpty else {
            announce(r, pieces)
            // Asked again once the iPhone knows the recording, it names what it lacks.
            if !underwayIds().contains(r.id) { channel.send(.waiting([r.id])) }
            return
        }
        let real = Set(Stretch.all(in: pieces))
        for stretch in stretches where real.contains(stretch) && !underway.contains(.chunk(id: r.id, stretch)) { try? send(r.id, stretch) }
    }

    private func send(_ id: String, _ stretch: Stretch) throws {
        let file = try FileHandle(forReadingFrom: store.piece(id, stretch.piece))
        defer { try? file.close() }
        try file.seek(toOffset: UInt64(stretch.offset))
        guard let data = try file.read(upToCount: stretch.bytes), data.count == stretch.bytes else { throw CocoaError(.fileReadCorruptFile) }
        try FileManager.default.createDirectory(at: copies, withIntermediateDirectories: true)
        let copy = copies.appending(path: UUID().uuidString)
        try data.write(to: copy)
        channel.send(copy, .chunk(id: id, stretch))
    }
}
