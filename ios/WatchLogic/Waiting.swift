import Foundation

/// A finished recording that is still on the watch, as the screens show it.
struct WaitingRecording: Identifiable, Equatable {
    var id: String
    var startedAt: Date
    var length: TimeInterval
    var finishedAt: Date
    var onPhone: Bool

    static func all(in store: WatchStore) -> [WaitingRecording] {
        store.all().reversed().compactMap { r in
            guard let finishedAt = r.finishedAt else { return nil }
            // After a crash the length is not known. The microphone's setting, 6000 bytes a second, tells it well enough.
            let length = max(r.elapsed, Double(store.bytes(r)) / 6000)
            return WaitingRecording(id: r.id, startedAt: r.startedAt, length: length, finishedAt: finishedAt, onPhone: store.sending(r.id).onPhone)
        }
    }

    var words: String {
        let minutes = Int((length / 60).rounded())
        let time = minutes < 1 ? "\(Int(length)) sec" : minutes < 60 ? "\(minutes) min" : "\(minutes / 60) h \(minutes % 60) min"
        return "\(time), \(onPhone ? "waiting for the web" : "sending to iPhone")"
    }
}

/// What the first screen has to say about recordings that are still here.
enum Attention: Equatable {
    case none, openPhone, late

    static func about(_ waiting: [WaitingRecording], needsOpening: Bool, now: Date = Date()) -> Attention {
        if waiting.isEmpty { return .none }
        if needsOpening { return .openPhone }
        return waiting.contains { now.timeIntervalSince($0.finishedAt) > 86_400 } ? .late : .none
    }
}
