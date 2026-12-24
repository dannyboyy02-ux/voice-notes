import Foundation
import Observation

/// The watch's microphone. WatchMicrophone is the real one.
@MainActor
protocol Microphone: AnyObject {
    func allowed() async -> Bool
    /// Opens the microphone into a new file.
    func start(_ file: URL) throws
    /// Seconds in the file so far.
    var time: TimeInterval { get }
    /// Loudness in decibels under full scale. Nil when no sound arrives at all.
    var level: Double? { get }
    /// Closes the file.
    func stop()
    /// Lets other apps have the sound back, and lets the watch put this app to sleep.
    func letGo()
}

/// Records on the watch. Every pause closes a file, and every resume starts the next, so what was said is safe.
@MainActor @Observable
final class WatchRecorder {
    enum Phase: Equatable { case ready, recording, paused(byWatch: Bool) }
    enum Problem: Equatable { case notAllowed, noSpace, noSound }

    static let beat: TimeInterval = 0.5
    static let bars = 10
    private let quietLimit: TimeInterval
    static let quietWarning: TimeInterval = 60
    /// Room for over four hours of sound.
    private static let spaceToStart = 100 * 1024 * 1024
    private static let spaceToGoOn = 20 * 1024 * 1024
    private static let leastSound: TimeInterval = 5

    private(set) var phase = Phase.ready
    private(set) var problem: Problem?
    /// Where the running clock counts from.
    private(set) var clockStart = Date.distantPast
    /// When the recording stops by itself, once that is near.
    private(set) var quietStop: Date?
    /// How loud the last few seconds were, from 0 to 1, for the bars on the screen.
    private(set) var levels: [Double] = []
    var elapsed: TimeInterval { (live?.elapsed ?? 0) + pieceTime }

    /// Asks for attention with a tap on the wrist.
    @ObservationIgnored var tap: () -> Void = {}
    /// There is something to send. Returns once it is on its way.
    @ObservationIgnored var send: () async -> Void = {}

    private var live: WatchRecording?
    private var pieceTime: TimeInterval = 0
    @ObservationIgnored private let store: WatchStore
    @ObservationIgnored private let mic: Microphone
    @ObservationIgnored private let now: () -> Date
    @ObservationIgnored private let space: () -> Int
    @ObservationIgnored private var silence: SilenceWatch
    @ObservationIgnored private var lastGrowth = Date.distantPast
    @ObservationIgnored private var lastSend = Date.distantPast
    @ObservationIgnored private var starting = false

    init(store: WatchStore, mic: Microphone, quietLimit: TimeInterval = 600, now: @escaping () -> Date = { Date() }, space: @escaping () -> Int) {
        (self.store, self.mic, self.quietLimit, self.now, self.space) = (store, mic, quietLimit, now, space)
        silence = SilenceWatch(now: now)
        live = store.recover(now: now())
        if live != nil { phase = .paused(byWatch: false) }
    }

    func start() async {
        guard live == nil, !starting else { return }
        starting = true
        defer { starting = false }
        guard await mic.allowed() else { return problem = .notAllowed }
        guard space() > Self.spaceToStart else { return problem = .noSpace }
        let r = WatchRecording(startedAt: now())
        live = r
        guard listen() else {
            live = nil
            return store.remove(r.id)
        }
    }

    func resume() {
        guard case .paused = phase else { return }
        _ = listen()
    }

    /// The button on the watch face: whatever was going on, afterwards it records. A meeting paused today goes on. One
    /// forgotten before that is a different meeting, so it is ended and sent.
    func record() async {
        guard case .paused = phase, let live else { return await start() }
        if now().timeIntervalSince(live.startedAt) < 12 * 3600 { return resume() }
        await stop(byOwner: false)
        await start()
    }

    func pause() { hold(byWatch: false) }

    /// A call, Siri or a fault took the microphone. The watch does not let an app out of sight open it again, so
    /// going on needs a tap.
    func interrupted() { hold(byWatch: true) }

    func keepRecording() {
        silence.reset()
        quietStop = nil
    }

    /// Ends it and sends it. Only the owner's own Stop, straight after starting, is taken for a stray tap.
    func stop(byOwner: Bool = true) async {
        guard live != nil else { return }
        closePiece()
        guard var r = live else { return }
        r.paused = false
        r.finishedAt = now()
        live = nil
        phase = .ready
        let bytes = store.bytes(r)
        if bytes == 0 || (byOwner && r.elapsed < 2 && bytes < WatchStore.strayTapBytes) {
            store.remove(r.id)
        } else {
            // If this fails the recording is still there unfinished, and is found when the app is next opened.
            try? store.save(r)
        }
        // The microphone's session is what keeps the app awake, so it is let go only after this.
        await send()
        if live == nil { mic.letGo() }
    }

    /// Called twice a second while recording.
    func tick() async {
        guard phase == .recording else { return }
        let time = mic.time, at = now()
        if time > pieceTime { (pieceTime, lastGrowth) = (time, at) }
        // A clock that runs on while nothing is recorded would be a lie.
        guard at.timeIntervalSince(lastGrowth) < Self.leastSound else { return interrupted() }
        let start = at.addingTimeInterval(-elapsed)
        if abs(start.timeIntervalSince(clockStart)) > 1 { clockStart = start }

        let level = mic.level
        levels = levels.suffix(Self.bars - 1) + [level.map { max(0, min(1, ($0 + 60) / 50)) } ?? 0]
        silence.hear(level, after: Self.beat)
        let left = quietLimit - silence.quietFor
        if left <= 0 { return await stop(byOwner: false) }
        if left > Self.quietWarning { if quietStop != nil { quietStop = nil } } else if quietStop == nil {
            quietStop = at.addingTimeInterval(left)
            tap()
        }
        guard at.timeIntervalSince(lastSend) >= 60 else { return }
        lastSend = at
        if space() < Self.spaceToGoOn {
            problem = .noSpace
            tap()
            return await stop(byOwner: false)
        }
        await send()
    }

    private func listen() -> Bool {
        guard var r = live else { return false }
        r.paused = false
        r.pieces += 1
        do {
            // Written down before the microphone opens, so a crash leaves no sound that nobody knows of.
            try store.save(r)
            try mic.start(store.piece(r.id, r.pieces - 1))
        } catch {
            problem = .noSound
            // Still paused as it was. The empty piece does no harm.
            r.paused = true
            live = r
            try? store.save(r)
            return false
        }
        live = r
        problem = nil
        phase = .recording
        pieceTime = 0
        lastGrowth = now()
        lastSend = now()
        clockStart = now().addingTimeInterval(-r.elapsed)
        keepRecording()
        return true
    }

    private func hold(byWatch: Bool) {
        guard phase == .recording else { return }
        closePiece()
        live?.paused = true
        if let live { try? store.save(live) }
        phase = .paused(byWatch: byWatch)
        mic.letGo()
        if byWatch { tap() }
    }

    private func closePiece() {
        guard phase == .recording else { return }
        live?.elapsed += max(pieceTime, mic.time)
        pieceTime = 0
        quietStop = nil
        mic.stop()
    }
}
