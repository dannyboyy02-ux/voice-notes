import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Uploads that iPhone carries out also while the app is closed. BackgroundUploads is the real one.
protocol Carrier: Sendable {
    /// Names of the uploads under way or waiting their turn.
    func running() async -> Set<String>
    func start(_ request: URLRequest, _ file: URL, name: String, notBefore: Date?)
    func stop(_ recording: String) async
    /// Has the app look again at about this time, also when it is closed by then.
    func wake(at: Date) async
}

/// Takes watch recordings in, sees them onto the server, and only then tells the watch that it may delete them.
/// What comes in is handled one at a time (WatchLink), so no two steps of one recording ever cross.
actor WatchInbox {
    enum Event: Sendable {
        case chunk(URL, id: String, Stretch)
        case message(WatchMessage)
        /// Something from the watch was put on disk (InboxStore.keep).
        case arrived
        /// An upload ended: with the server's answer, or without one.
        case uploaded(name: String, status: Int?)
        /// The app started, came to the front or was signed in: go on with whatever is unfinished.
        case look
    }

    /// For the web app's Settings.
    struct Waiting: Encodable, Equatable {
        var id: String
        var startedAt: Double
        var state: String
        var problem: String?
    }

    private let store: InboxStore
    private let server: Server
    private let carrier: Carrier
    private let join: @Sendable (_ pieces: [URL], _ folder: URL) async throws -> [Joined]
    private let tell: @Sendable (PhoneMessage) -> Void
    private let now: @Sendable () -> Date

    init(store: InboxStore, server: Server, carrier: Carrier, join: @escaping @Sendable ([URL], URL) async throws -> [Joined],
         tell: @escaping @Sendable (PhoneMessage) -> Void, now: @escaping @Sendable () -> Date = { Date() }) {
        (self.store, self.server, self.carrier, self.join, self.tell, self.now) = (store, server, carrier, join, tell, now)
    }

    func handle(_ event: Event) async {
        switch event {
        case .chunk(let file, let id, let stretch): await take(file, id, stretch)
        case .message(.finished(let id, let startedAt, let timeZone, let pieces)):
            guard isOurs(id) else { return }
            if store.isSettled(id) { return tell(.confirmed(id)) }
            var r = store.load(id) ?? Incoming(id: id)
            guard r.pieces == nil else { return }
            (r.startedAt, r.timeZone, r.pieces) = (startedAt, timeZone, pieces)
            try? store.save(r)
            await advance(id)
        case .message(.waiting(let ids)):
            for id in ids where isOurs(id) { await answer(id) }
        case .message(.discarded(let id)):
            guard isOurs(id) else { return }
            await carrier.stop(id)
            try? store.settle(id, now: now())
            store.remove(id)
        case .message(.chunk): break // always comes with a file
        case .uploaded(let name, let status): await uploaded(name, status)
        case .arrived: await takeArrivals()
        case .look:
            await takeArrivals()
            for r in store.all() {
                // The watch sends these again unless they are on their way.
                if r.pieces != nil, !r.missing.isEmpty { await answer(r.id) } else { await advance(r.id) }
            }
        }
    }

    /// Each is dropped only after it was dealt with. Doing one twice changes nothing.
    private func takeArrivals() async {
        for place in store.arrived() {
            let sound = place.deletingPathExtension().appendingPathExtension("sound")
            switch (try? Data(contentsOf: place)).flatMap({ try? JSONDecoder().decode(WatchMessage.self, from: $0) }) {
            case .chunk(let id, let stretch): await handle(.chunk(sound, id: id, stretch))
            case .some(let message): await handle(.message(message))
            case nil: break
            }
            try? FileManager.default.removeItem(at: place)
        }
    }

    func waiting() async -> [Waiting] {
        let running = await carrier.running()
        return store.all().compactMap { r in
            guard let startedAt = r.startedAt else { return nil }
            let sending = r.parts?.contains { running.contains(name(r, $0)) } ?? false
            return Waiting(id: r.id, startedAt: startedAt.timeIntervalSince1970 * 1000,
                           state: r.parts == nil && r.problem == nil ? "arriving" : sending ? "uploading" : "waiting", problem: r.problem)
        }
    }

    // MARK: From the watch

    /// Ids become names of folders, so nothing but an id is let through.
    private func isOurs(_ id: String) -> Bool { UUID(uuidString: id) != nil }

    private func take(_ file: URL, _ id: String, _ stretch: Stretch) async {
        defer { try? FileManager.default.removeItem(at: file) }
        guard isOurs(id), (0..<100_000).contains(stretch.piece), stretch.offset >= 0, stretch.offset % Stretch.size == 0, (1...Stretch.size).contains(stretch.bytes) else { return }
        if store.isSettled(id) { return tell(.confirmed(id)) }
        var r = store.load(id) ?? Incoming(id: id)
        guard r.parts == nil, !r.have.contains(stretch) else { return }
        do {
            try store.write(file, id, stretch)
            r.have.insert(stretch)
            try store.save(r)
        } catch {
            return // Not kept, so not counted: the watch is asked for it again.
        }
        await advance(id)
    }

    private func answer(_ id: String) async {
        if store.isSettled(id) { return tell(.confirmed(id)) }
        guard let r = store.load(id), r.pieces != nil else { return tell(.resend(id: id, [])) }
        guard r.missing.isEmpty else { return tell(.resend(id: id, Array(r.missing.prefix(500)))) }
        tell(.received(id))
        await advance(id)
    }

    // MARK: To the server

    private func name(_ r: Incoming, _ part: Incoming.Part) -> String { "\(r.id)/\(part.id)" }

    /// Changes what is kept of a recording, unless the owner deleted it meanwhile.
    private func change(_ id: String, _ how: (inout Incoming) -> Void) throws {
        guard var r = store.load(id) else { return }
        how(&r)
        try store.save(r)
    }

    /// Takes a recording as far as it will go now. Every step is kept as it is done, so this can be called at any time.
    private func advance(_ id: String) async {
        guard let r = store.load(id), let pieces = r.pieces, r.missing.isEmpty else { return }
        do {
            guard try await joined(r, pieces) else { return }
            let running = await carrier.running()
            for n in (store.load(id)?.parts ?? []).indices { try await send(id, n, running) }
            guard let r = store.load(id), let parts = r.parts else { return }
            if r.problem != nil { try change(id) { $0.problem = nil } }
            guard parts.allSatisfy(\.saved) else { return }
            // Written down first: if the app is closed at any point after this, the watch still gets its answer.
            try store.settle(id, now: now())
            tell(.confirmed(id))
            await carrier.stop(id)
            store.remove(id)
            await server.kick()
        } catch { await failed(id, error) }
    }

    /// Says what is wrong, and has another go later where time may cure it.
    private func failed(_ id: String, _ error: Error) async {
        try? change(id) { $0.problem = error is URLError ? "No connection" : error.localizedDescription }
        let passes = if case .server(let status) = error as? Account.Problem { status == 429 || status >= 500 } else { error is URLError }
        if passes { await carrier.wake(at: now().addingTimeInterval(Self.pause)) }
    }
    private static let pause: TimeInterval = 600

    /// Checks that every piece is what the watch recorded, and joins them. False when something has to come again.
    private func joined(_ r: Incoming, _ pieces: [Piece]) async throws -> Bool {
        if r.parts != nil { return true }
        let damaged = pieces.indices.filter { (try? Fingerprint.of(store.piece(r.id, $0))) != pieces[$0].sha256 && pieces[$0].bytes > 0 }
        guard damaged.isEmpty else {
            for n in damaged { try? FileManager.default.removeItem(at: store.piece(r.id, n)) }
            try change(r.id) { $0.have = $0.have.filter { !damaged.contains($0.piece) } }
            tell(.resend(id: r.id, Stretch.all(in: pieces).filter { damaged.contains($0.piece) }))
            return false
        }
        tell(.received(r.id))
        let used = pieces.indices.filter { pieces[$0].bytes > 0 }.map { store.piece(r.id, $0) }
        let files = try await join(used, store.folder(r.id))
        try change(r.id) {
            $0.parts = files.enumerated().map { n, f in
                Incoming.Part(id: Incoming.partId(r.id, n + 1), file: f.file, mimeType: f.mimeType, bytes: f.bytes, durationMs: f.durationMs)
            }
        }
        for file in used { try? FileManager.default.removeItem(at: file) }
        return true
    }

    private func send(_ id: String, _ n: Int, _ running: Set<String>) async throws {
        guard let r = store.load(id), let parts = r.parts, !parts[n].saved else { return }
        let part = parts[n]
        if part.uploaded {
            let before = parts[..<n].reduce(0) { $0 + $1.durationMs }
            try await server.add(part, number: n + 1, startedAt: (r.startedAt ?? now()).addingTimeInterval(Double(before) / 1000), timeZone: r.timeZone ?? "UTC")
            guard try await server.has(part) else { throw Account.Problem.server(200) }
        } else if running.contains(name(r, part)) {
            return
        } else if try await isNew(part) {
            return try await upload(r, n)
        }
        try change(id) { $0.parts?[n].saved = true }
    }

    /// Whether the server lacks it, so that nothing is uploaded over a recording it already works on. Without a connection
    /// it is taken to be new: the upload then waits for the connection by itself, also with the app closed.
    private func isNew(_ part: Incoming.Part) async throws -> Bool {
        do { return try await !server.has(part) } catch is URLError { return true }
    }

    private func upload(_ r: Incoming, _ n: Int, notBefore: Date? = nil) async throws {
        guard let part = r.parts?[n] else { return }
        let (request, until) = try await server.upload(part)
        try change(r.id) { $0.parts?[n].signedUntil = until }
        carrier.start(request, store.folder(r.id).appending(path: part.file), name: name(r, part), notBefore: notBefore)
    }

    private func uploaded(_ name: String, _ status: Int?) async {
        let ids = name.split(separator: "/").map(String.init)
        guard ids.count == 2, isOurs(ids[0]), let r = store.load(ids[0]), let n = r.parts?.firstIndex(where: { $0.id == ids[1] }), let part = r.parts?[n], !part.saved else { return }
        if part.uploaded { return await advance(r.id) }
        if let status, (200..<300).contains(status) {
            try? change(r.id) { $0.parts?[n].uploaded = true }
            return await advance(r.id)
        }
        do {
            // Storage answers a sign-in that ran out while the upload waited its turn with 400.
            let expired = [400, 401, 403].contains(status) && (part.signedUntil ?? .distantPast) <= now()
            if let status, (400..<500).contains(status), status != 429, status != 408, !expired { throw Account.Problem.server(status) }
            // A little later, so that a server in trouble is not asked over and over.
            try await upload(r, n, notBefore: expired ? nil : now().addingTimeInterval(Self.pause))
            try change(r.id) { $0.problem = expired ? nil : status.map { Account.Problem.server($0).localizedDescription } ?? "No connection" }
        } catch { await failed(r.id, error) }
    }
}

/// One finished file that joining made.
struct Joined: Sendable, Equatable {
    var file: String
    var mimeType: String
    var bytes: Int
    var durationMs: Int
}
