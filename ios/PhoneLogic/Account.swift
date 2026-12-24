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
    var email: String
    var accessToken: String
    var refreshToken: String
    var expiresAt: Date
    /// The server no longer accepts it. The email is kept, so that only the password has to be typed.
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
        case signIn, wrongPassword, notOwner, server(Int)
        var errorDescription: String? {
            switch self {
            case .signIn: "Sign in again."
            case .wrongPassword: "That email or password is not right."
            case .notOwner: "That is not the owner's account."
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
        guard let have = try current(), !have.refused else { throw Problem.signIn }
        if have.accessToken != old, have.expiresAt > now().addingTimeInterval(seconds) { return have }
        if let refreshing { return try await refreshing.value }
        let task = Task { try await refresh(have) }
        refreshing = task
        defer { refreshing = nil }
        return try await task.value
    }

    /// The password is used for this one request and kept nowhere.
    func connect(email: String, password: String) async throws {
        struct Config: Decodable { var supabaseUrl: URL?, supabaseAnonKey: String? }
        let (data, status) = try await web.send(URLRequest(url: home.appending(path: "api/config")))
        guard status == 200, let config = try? JSONDecoder().decode(Config.self, from: data), let key = config.supabaseAnonKey,
              let supabase = config.supabaseUrl, supabase.scheme == "https" || supabase.host() == "127.0.0.1" else { throw Problem.server(status) }
        let (answer, signedIn) = try await token(supabase, key, "password", ["email": email, "password": password])
        guard signedIn == 200 else { throw [400, 401, 403].contains(signedIn) ? Problem.wrongPassword : .server(signedIn) }
        let fresh = try read(answer, supabase, key)
        // The server serves one account. This says whether it is this one.
        let (_, checked) = try await web.send(.post(home.appending(path: "api/sync"), fresh))
        guard checked == 200 else { throw checked == 403 ? Problem.notOwner : .server(checked) }
        try save(fresh)
    }

    func forget() throws { try vault.write(nil) }

    private func refresh(_ old: SignIn) async throws -> SignIn {
        let (answer, status) = try await token(old.supabase, old.key, "refresh_token", ["refresh_token": old.refreshToken])
        // Signed out, or signed in anew, while this was on its way: that stands.
        guard let latest = try current() else { throw Problem.signIn }
        if latest.refreshToken != old.refreshToken { return latest }
        if [400, 401, 403, 404].contains(status) {
            var refused = old
            refused.refused = true
            try save(refused)
            throw Problem.signIn
        }
        guard status == 200 else { throw Problem.server(status) }
        let fresh = try read(answer, old.supabase, old.key)
        try save(fresh)
        return fresh
    }

    private func token(_ supabase: URL, _ key: String, _ kind: String, _ body: [String: String]) async throws -> (Data, Int) {
        var request = URLRequest(url: supabase.appending(path: "auth/v1/token").appending(queryItems: [URLQueryItem(name: "grant_type", value: kind)]))
        request.httpMethod = "POST"
        request.setValue(key, forHTTPHeaderField: "apikey")
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.httpBody = try JSONEncoder().encode(body)
        return try await web.send(request)
    }

    private func read(_ answer: Data, _ supabase: URL, _ key: String) throws -> SignIn {
        struct Answer: Decodable {
            struct User: Decodable { var id: String, email: String? }
            var access_token: String, refresh_token: String, expires_in: Double, user: User
        }
        let a = try JSONDecoder().decode(Answer.self, from: answer)
        return SignIn(supabase: supabase, key: key, userId: a.user.id, email: a.user.email ?? "", accessToken: a.access_token,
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
