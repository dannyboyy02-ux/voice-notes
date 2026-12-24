import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// The server, as src/lib/recorder/upload.ts uses it: the sound into Storage, then its row in `recordings`.
struct Server: Sendable {
    let account: Account
    let web: Web
    let home: URL

    /// Uploads run without the app, so the sign-in should last until this one's turn comes. Without a connection to
    /// renew it, the one at hand has to do: if it has run out by then, the answer wakes the app, which renews it.
    func upload(_ part: Incoming.Part) async throws -> (URLRequest, signedUntil: Date) {
        let signIn: SignIn
        do { signIn = try await account.signIn(goodFor: 50 * 60) } catch let error as URLError {
            guard let old = try await account.current() else { throw error }
            signIn = old
        }
        var request = URLRequest.post(signIn.supabase.appending(path: "storage/v1/object/audio/\(path(part, signIn))"), signIn)
        request.setValue(signIn.key, forHTTPHeaderField: "apikey")
        request.setValue("true", forHTTPHeaderField: "x-upsert")
        request.setValue(part.mimeType, forHTTPHeaderField: "content-type")
        return (request, signIn.expiresAt)
    }

    func has(_ part: Incoming.Part) async throws -> Bool {
        let data = try await rows { _ in
            ("GET", [URLQueryItem(name: "id", value: "eq.\(part.id)"), URLQueryItem(name: "select", value: "id")], nil)
        }
        return try JSONDecoder().decode([[String: String]].self, from: data).contains { $0["id"] == part.id }
    }

    /// Adds the row that has the recording transcribed. One that is already there is left as it is.
    func add(_ part: Incoming.Part, number: Int, startedAt: Date, timeZone: String) async throws {
        struct Row: Encodable {
            var id, user_id, started_at, time_zone: String
            var duration_ms: Int
            var storage_path, mime_type: String
            var bytes, part: Int
        }
        _ = try await rows { signIn in
            let row = Row(id: part.id, user_id: signIn.userId, started_at: startedAt.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true)),
                          time_zone: timeZone, duration_ms: part.durationMs, storage_path: path(part, signIn), mime_type: part.mimeType, bytes: part.bytes, part: number)
            return ("POST", [URLQueryItem(name: "on_conflict", value: "id")], try JSONEncoder().encode(row))
        }
    }

    /// Has the server start at once. If this fails, its scheduler picks the recording up within a minute or so.
    func kick() async {
        guard let signIn = try? await account.signIn() else { return }
        _ = try? await web.send(.post(home.appending(path: "api/kick"), signIn))
    }

    private func path(_ part: Incoming.Part, _ signIn: SignIn) -> String {
        "\(signIn.userId)/\(part.id).\(part.mimeType == "audio/mp4" ? "m4a" : "aac")"
    }

    private func rows(_ make: (SignIn) throws -> (String, [URLQueryItem], Data?)) async throws -> Data {
        var signIn = try await account.signIn()
        for again in [true, false] {
            let (method, query, body) = try make(signIn)
            var request = URLRequest(url: signIn.supabase.appending(path: "rest/v1/recordings").appending(queryItems: query))
            request.httpMethod = method
            request.httpBody = body
            for (name, value) in ["authorization": "Bearer \(signIn.accessToken)", "apikey": signIn.key, "content-type": "application/json",
                                  "prefer": "resolution=ignore-duplicates,return=minimal"] { request.setValue(value, forHTTPHeaderField: name) }
            let (data, status) = try await web.send(request)
            if (200..<300).contains(status) { return data }
            guard status == 401, again else { throw Account.Problem.server(status) }
            signIn = try await account.signIn(unlike: signIn.accessToken)
        }
        throw Account.Problem.server(401)
    }
}
