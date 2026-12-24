import Foundation

/// One file of sound as the watch closed it. Every pause ends a piece and every resume starts the next.
struct Piece: Codable, Equatable {
    var bytes: Int
    /// Tells whether what arrived is, to the last byte, what the watch recorded.
    var sha256: String
}

/// A stretch of one piece: what one transfer carries.
struct Stretch: Codable, Hashable {
    /// Small, because a large transfer can stand still for a long time out of sight.
    static let size = 1024 * 1024

    var piece: Int
    var offset: Int
    var bytes: Int

    static func all(in pieces: [Piece]) -> [Stretch] {
        pieces.enumerated().flatMap { n, piece in
            stride(from: 0, to: piece.bytes, by: size).map { Stretch(piece: n, offset: $0, bytes: min(size, piece.bytes - $0)) }
        }
    }
}

/// What the watch tells the iPhone.
enum WatchMessage: Codable, Equatable {
    /// Travels with each transfer.
    case chunk(id: String, Stretch)
    /// The recording is over, and this is all of it.
    case finished(id: String, startedAt: Date, timeZone: String, pieces: [Piece])
    /// Everything has been sent for these, and the watch still has them. What became of them?
    case waiting([String])
    /// The owner deleted it on the watch.
    case discarded(String)
}

/// What the iPhone answers.
enum PhoneMessage: Codable, Equatable {
    /// The server has it. The only message on which the watch deletes a recording.
    case confirmed(String)
    /// All of it is on the iPhone, on its way to the server.
    case received(String)
    /// These did not arrive, or arrived damaged. None named: the iPhone does not know the recording, so say what it is.
    case resend(id: String, [Stretch])
}

/// How the iPhone app stands. Only the newest counts, so it travels as the application context.
struct PhoneState: Codable, Equatable {
    var needsOpening: Bool
}

/// Messages travel as dictionaries, which is what WatchConnectivity takes.
enum Wire {
    static func pack(_ message: some Encodable) -> [String: Any] {
        ["v": 1, "message": (try? JSONEncoder().encode(message)) ?? Data()]
    }

    static func unpack<T: Decodable>(_ packed: [String: Any]?, as type: T.Type = T.self) -> T? {
        guard packed?["v"] as? Int == 1, let data = packed?["message"] as? Data else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }
}
