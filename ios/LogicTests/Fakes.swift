import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

extension URL {
    /// A new place that nothing else uses.
    static func scratch() -> URL { FileManager.default.temporaryDirectory.appending(path: "logic-tests/\(UUID().uuidString)") }
}

final class Clock: @unchecked Sendable { var now = Date(timeIntervalSince1970: 1_800_000_000) }

@MainActor
final class FakeMicrophone: Microphone {
    var isAllowed = true, fails = false, released = false
    var time: TimeInterval = 0
    var level: Double?
    private var file: FileHandle?

    nonisolated init() {}
    func allowed() async -> Bool { isAllowed }
    func start(_ url: URL) throws {
        if fails { throw CocoaError(.fileNoSuchFile) }
        try Data().write(to: url)
        (file, time, released) = (try FileHandle(forWritingTo: url), 0, false)
    }
    func record(_ seconds: Double) {
        guard let file else { return }
        file.write(Data(count: Int(seconds * 6000)))
        time += seconds
    }
    func stop() { try? file?.close(); file = nil }
    func release() { released = true }
}

final class FakeChannel: PhoneChannel, @unchecked Sendable {
    var isOpen = true
    var underway: [WatchMessage] = []
    var messages: [WatchMessage] = []
    var files: [(URL, WatchMessage)] = []
    var stretches: [Stretch] { files.compactMap { if case .chunk(_, let s) = $0.1 { s } else { nil } } }

    func send(_ message: WatchMessage) { messages.append(message) }
    func send(_ file: URL, _ message: WatchMessage) { files.append((file, message)) }
}

final class FakeVault: Vault, @unchecked Sendable {
    var data: Data?
    var locked = false
    func read() throws -> Data? { if locked { throw CocoaError(.fileReadNoPermission) }; return data }
    func write(_ data: Data?) throws { self.data = data }
}

/// Uploads as iPhone would carry them out: they are handed to the server only when the test says so.
final class FakeCarrier: Carrier, @unchecked Sendable {
    struct Upload { var request: URLRequest, file: URL, name: String, notBefore: Date? }
    var uploads: [Upload] = []
    var started = 0
    func running() async -> Set<String> { Set(uploads.map(\.name)) }
    func start(_ request: URLRequest, _ file: URL, name: String, notBefore: Date?) {
        started += 1
        uploads.append(Upload(request: request, file: file, name: name, notBefore: notBefore))
    }
    func stop(_ recording: String) async { uploads.removeAll { $0.name.hasPrefix(recording) } }
}

/// Stands in for Supabase and this app's own server, with the rules that matter here (supabase/setup.sql).
actor FakeServer: Web {
    static let columns: Set = ["id", "user_id", "started_at", "time_zone", "duration_ms", "storage_path", "mime_type", "bytes", "part", "folder_id"]
    let clock: Clock
    var rows: [[String: any Sendable]] = []
    var files: [String: Data] = [:]
    var tokens = ["refresh-0"]
    var access: [String: Date] = [:]
    var refreshes = 0, kicks = 0
    var offline = false, refuseRefresh = false, isOwner = true
    var failRows = 0
    init(clock: Clock) { self.clock = clock }

    func set(offline: Bool? = nil, refuseRefresh: Bool? = nil, isOwner: Bool? = nil, failRows: Int? = nil) {
        if let offline { self.offline = offline }
        if let refuseRefresh { self.refuseRefresh = refuseRefresh }
        if let isOwner { self.isOwner = isOwner }
        if let failRows { self.failRows = failRows }
    }
    var ids: [String] { rows.compactMap { $0["id"] as? String } }
    func endSessions() { access = [:] }

    private func session() -> (Data, Int) {
        let n = tokens.count
        tokens.append("refresh-\(n)")
        access["access-\(n)"] = clock.now + 3600
        return (Data(#"{"access_token":"access-\#(n)","refresh_token":"refresh-\#(n)","expires_in":3600,"user":{"id":"owner","email":"me@example.com"}}"#.utf8), 200)
    }

    private func signedIn(_ request: URLRequest) -> Bool {
        let token = (request.value(forHTTPHeaderField: "authorization") ?? "").replacingOccurrences(of: "Bearer ", with: "")
        return (access[token] ?? .distantPast) > clock.now
    }

    func upload(_ u: FakeCarrier.Upload) throws -> Int {
        guard signedIn(u.request) else { return 400 } // as Storage answers a sign-in that ran out
        guard u.request.value(forHTTPHeaderField: "x-upsert") == "true" else { return 409 }
        files[u.request.url!.path.replacingOccurrences(of: "/storage/v1/object/audio/", with: "")] = try Data(contentsOf: u.file)
        return 200
    }

    func send(_ request: URLRequest) async throws -> (Data, Int) {
        await Task.yield()
        if offline { throw URLError(.notConnectedToInternet) }
        let url = request.url!
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let body = request.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: any Sendable] } ?? [:]
        switch url.path {
        case "/api/config": return (Data(#"{"supabaseUrl":"https://db.test","supabaseAnonKey":"public","missing":[]}"#.utf8), 200)
        case "/api/sync": return (Data(), signedIn(request) ? (isOwner ? 200 : 403) : 401)
        case "/api/kick": kicks += 1; return (Data(), 202)
        case "/auth/v1/token":
            if query.first?.value == "password" { return body["password"] as? String == "right" ? session() : (Data(), 400) }
            refreshes += 1
            guard !refuseRefresh, body["refresh_token"] as? String == tokens.last else { return (Data(), 400) }
            return session()
        case "/rest/v1/recordings":
            guard signedIn(request) else { return (Data(), 401) }
            if request.httpMethod == "GET" {
                let id = query.first { $0.name == "id" }?.value?.replacingOccurrences(of: "eq.", with: "") ?? ""
                return (Data(ids.contains(id) ? #"[{"id":"\#(id)"}]"#.utf8 : "[]".utf8), 200)
            }
            if failRows > 0 { failRows -= 1; return (Data(), 503) }
            guard Set(body.keys).isSubset(of: Self.columns), let id = body["id"] as? String, let path = body["storage_path"] as? String, files[path] != nil else { return (Data(), 403) }
            if !ids.contains(id) { rows.append(body) }
            return (Data(), 201)
        default: return (Data(), 404)
        }
    }
}
