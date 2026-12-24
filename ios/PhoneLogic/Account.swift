import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// The iPhone app's own sign-in, for sending watch recordings while the web page is asleep.
struct SignIn: Codable, Equatable {
    var supabase: URL
    /// The publishable key, which the web app hands to every browser.
    var key: String
    var userId: String
    var accessToken: String
    var refreshToken: String
    var expiresAt: Date
    /// The server no longer accepts it. The page gets a new one when the app is next opened.
    var refused = false
}

/// Where the sign-in is kept. Keychain is the real one.
protocol Vault: Sendable {
    /// Nil when there is none. Throws when it cannot be read at the moment.
    func read() throws -> Data?
    func write(_ data: Data?) throws
}

protocol Web: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, Int)
}

actor Account {
    enum Problem: LocalizedError, Equatable {
        case notConnected, server(Int)
        var errorDescription: String? {
            switch self {
            case .notConnected: "Not connected"
            case .server(let status): "The server did not answer as it should (\(status))."
            }
        }
    }

    private let vault: Vault
    private let web: Web
    private let home: URL
    private let now: @Sendable () -> Date
    private var refreshing: Task<SignIn, Error>?

    init(vault: Vault, web: Web, home: URL, now: @escaping @Sendable () -> Date = { Date() }) {
        self.vault = vault
        self.web = web
        self.home = home
        self.now = now
    }

    func current() throws -> SignIn? {
        try vault.read().flatMap { try? JSONDecoder().decode(SignIn.self, from: $0) }
    }

    /// A sign-in good for at least this many seconds more. A refresh token works once, so whoever asks while one is
    /// being used waits for the same answer.
    func signIn(goodFor seconds: TimeInterval = 60, unlike old: String? = nil) async throws -> SignIn {
        guard let have = try current(), !have.refused else { throw Problem.notConnected }
        if have.accessToken != old, have.expiresAt > now().addingTimeInterval(seconds) { return have }
        if let refreshing { return try await refreshing.value }
        let task = Task { try await refresh(have) }
        refreshing = task
        defer { refreshing = nil }
        return try await task.value
    }

    /// Turns the one-time code that the page fetched for its signed-in owner into a sign-in of this app's own.
    func connect(code: String) async throws {
        struct Config: Decodable { var supabaseUrl: URL?, supabaseAnonKey: String? }
        let (data, status) = try await web.send(URLRequest(url: home.appending(path: "api/config")))
        guard status == 200, let config = try? JSONDecoder().decode(Config.self, from: data), let key = config.supabaseAnonKey,
              let supabase = config.supabaseUrl, supabase.scheme == "https" else { throw Problem.server(status) }
        let (answer, signedIn) = try await post("verify", supabase, key, ["type": "email", "token_hash": code])
        guard signedIn == 200 else { throw Problem.server(signedIn) }
        try save(read(answer, supabase, key))
    }

    func forget() throws { try vault.write(nil) }

    private func refresh(_ old: SignIn) async throws -> SignIn {
        let (answer, status) = try await post("token?grant_type=refresh_token", old.supabase, old.key, ["refresh_token": old.refreshToken])
        // Signed out, or signed in anew, while this was on its way: that stands.
        guard let latest = try current() else { throw Problem.notConnected }
        if latest.refreshToken != old.refreshToken { return latest }
        if [400, 401, 403, 404].contains(status) {
            var refused = old
            refused.refused = true
            try save(refused)
            throw Problem.notConnected
        }
        guard status == 200 else { throw Problem.server(status) }
        let fresh = try read(answer, old.supabase, old.key)
        try save(fresh)
        return fresh
    }

    private func post(_ path: String, _ supabase: URL, _ key: String, _ body: [String: String]) async throws -> (Data, Int) {
        var request = URLRequest(url: URL(string: "auth/v1/\(path)", relativeTo: supabase)!.absoluteURL)
        request.httpMethod = "POST"
        request.setValue(key, forHTTPHeaderField: "apikey")
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.httpBody = try JSONEncoder().encode(body)
        return try await web.send(request)
    }

    private func read(_ answer: Data, _ supabase: URL, _ key: String) throws -> SignIn {
        struct Answer: Decodable {
            struct User: Decodable { var id: String }
            var access_token: String, refresh_token: String, expires_in: Double, user: User
        }
        let a = try JSONDecoder().decode(Answer.self, from: answer)
        return SignIn(supabase: supabase, key: key, userId: a.user.id, accessToken: a.access_token,
                      refreshToken: a.refresh_token, expiresAt: now().addingTimeInterval(a.expires_in))
    }

    private func save(_ signIn: SignIn) throws { try vault.write(JSONEncoder().encode(signIn)) }
}

extension URLRequest {
    /// Signed as the owner.
    static func post(_ url: URL, _ signIn: SignIn) -> URLRequest {
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(signIn.accessToken)", forHTTPHeaderField: "authorization")
        return request
    }
}
