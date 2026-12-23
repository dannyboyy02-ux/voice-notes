import ActivityKit
import AVFoundation
import UIKit

/// Records in the app itself, so it carries on with the phone locked and can be paused, resumed and finished from there.
/// The web app shows it and takes the finished audio over (src/lib/recorder/native.ts).
@MainActor
final class VoiceRecorder: NSObject {
    static let shared = VoiceRecorder()

    /// What the web app is told. Its RecorderView is made from this.
    struct Status: Encodable {
        var phase: String
        var held = false
        var activeMs: Double = 0
        var startedAt: Double = 0
        var bytes = 0
        var level: Double?
        var quietStopIn: Int?
    }

    enum Problem: LocalizedError {
        case notAllowed, noSound
        var errorDescription: String? {
            switch self {
            case .notAllowed: "NotAllowed"
            case .noSound: "The microphone did not start."
            }
        }
    }

    /// Told ten times a second while recording, and at every change.
    var onStatus: (Status) -> Void = { _ in }
    /// A recording is finished and waits to be taken over. Returns once that is done, or could not be done now.
    var onFinished: () async -> Void = {}

    private var live: Recording?
    private var mic: AVAudioRecorder?
    /// The current piece's length when last looked at. AVAudioRecorder forgets it once stopped.
    private var pieceTime: TimeInterval = 0
    /// Something else has the microphone, such as a phone call.
    private var held = false
    private var ending = false
    private var watch = SilenceWatch()
    private var clock: Timer?
    private var quietStopIn: Int?
    private var level: Double?

    // MARK: Starting up

    /// Called as the app starts, also when a button on the lock screen started it.
    func wake() {
        RecordingControls.pause = { [weak self] in await self?.pause() }
        RecordingControls.resume = { [weak self] in await self?.resume() }
        RecordingControls.finish = { [weak self] in await self?.finish(.stopped) }
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(interrupted), name: AVAudioSession.interruptionNotification, object: nil)
        center.addObserver(self, selector: #selector(returned), name: UIApplication.didBecomeActiveNotification, object: nil)

        // The app was closed with a recording open. Paused, it is still there to go on with. Otherwise it ended there and then.
        for r in RecordingStore.all() where r.end == nil {
            if r.paused, live == nil { live = r } else { Task { if await close(r, .interrupted) { await onFinished() } } }
        }
        if live == nil { Task { await Band.clear() } }
    }

    var status: Status {
        guard let live else { return Status(phase: "idle") }
        return Status(phase: ending ? "saving" : live.paused ? "paused" : "recording", held: held, activeMs: elapsed * 1000,
                      startedAt: live.startedAt.timeIntervalSince1970 * 1000, bytes: Int(elapsed * 6000), level: level, quietStopIn: quietStopIn)
    }

    private var elapsed: TimeInterval { (live?.elapsed ?? 0) + (mic == nil ? 0 : pieceTime) }

    #if SELFTEST
    static var bands: String { Activity<RecordingAttributes>.activities.map { "\($0.activityState) \($0.content.state.phase)" }.joined(separator: ", ") }
    #endif

    // MARK: What the buttons do

    func start(quietMs: Double) async throws {
        guard live == nil else { return }
        guard await AVAudioApplication.requestRecordPermission() else { throw Problem.notAllowed }
        guard live == nil else { return }
        var r = Recording()
        r.quietMs = quietMs
        try RecordingStore.save(r)
        live = r
        do { try listen() } catch {
            live = nil
            RecordingStore.remove(r.id)
            throw error
        }
        await Band.show(.recording, elapsed)
        tell()
    }

    func pause() async {
        guard live != nil, !ending, live?.paused == false else { return }
        closePiece()
        held = false
        live?.paused = true
        save()
        // Lets music and other apps have the sound back while nothing is recorded.
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        await Band.show(.paused, elapsed)
        tell()
    }

    func resume() async {
        guard let r = live, !ending, r.paused || held else { return }
        do {
            try listen()
            live?.paused = false
            held = false
            save()
            await Band.show(.recording, elapsed)
        } catch {
            // Still paused, and still shown as paused. The next tap tries again.
        }
        tell()
    }

    func finish(_ end: Recording.End) async {
        guard live != nil, !ending else { return }
        ending = true
        closePiece()
        guard let r = live else { return }
        tell()
        // Out of sight, iPhone would otherwise stop the app as soon as the microphone is off.
        let app = UIApplication.shared
        var extra = UIBackgroundTaskIdentifier.invalid
        extra = app.beginBackgroundTask { app.endBackgroundTask(extra); extra = .invalid }
        let kept = await close(r, end)
        live = nil
        held = false
        ending = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        if kept, r.elapsed >= 2 { await Band.saved(r.elapsed) } else { await Band.clear() }
        tell()
        await onFinished()
        if extra != .invalid { app.endBackgroundTask(extra) }
    }

    func keepGoing() {
        watch.reset()
        quietStopIn = nil
        tell()
    }

    // MARK: The microphone

    /// Opens the microphone into a new piece.
    private func listen() throws {
        guard let r = live else { return }
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
            try session.setActive(true)
        } catch {
            // Out of sight, iPhone may refuse to silence another app's sound. Recording beside it is then allowed.
            try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .mixWithOthers])
            try session.setActive(true)
        }
        let new = try AVAudioRecorder(url: RecordingStore.piece(r, r.pieces), settings: [
            AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44_100, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 48_000,
        ])
        new.isMeteringEnabled = true
        new.delegate = self
        guard new.record() else { throw Problem.noSound }
        mic = new
        pieceTime = 0
        live?.pieces += 1
        save()
        watch.reset()
        let timer = Timer(timeInterval: 0.1, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.tick() } }
        RunLoop.main.add(timer, forMode: .common) // also while a finger is scrolling
        clock?.invalidate()
        clock = timer
    }

    private func closePiece() {
        clock?.invalidate()
        clock = nil
        level = nil
        quietStopIn = nil
        guard let old = mic else { return }
        pieceTime = max(pieceTime, old.currentTime)
        live?.elapsed += pieceTime
        mic = nil
        pieceTime = 0
        old.delegate = nil
        old.stop()
        save()
    }

    private func tick() {
        guard let mic, let r = live else { return }
        pieceTime = max(pieceTime, mic.currentTime)
        mic.updateMeters()
        let db = Double(mic.averagePower(forChannel: 0))
        let heard = db > -120 ? db : nil // the floor of the meter means no sound is arriving, not a quiet room
        level = heard.map { max(0, min(1, ($0 + 60) / 50)) } ?? 0
        watch.hear(heard, after: 0.1)
        if r.quietMs > 0 {
            let left = r.quietMs / 1000 - watch.quietFor
            quietStopIn = left <= min(60, r.quietMs / 3000) ? max(0, Int(left.rounded(.up))) : nil
            if left <= 0 { Task { await finish(.quiet) } }
        }
        tell()
    }

    // MARK: Calls and other interruptions

    @objc private func interrupted(_ note: Notification) {
        let kind = (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init)
        Task { @MainActor in
            if kind == .began { await hold() } else if kind == .ended, held { await resume() }
        }
    }

    @objc private func returned() {
        if held { Task { await resume() } }
        tell()
        // Finished out of sight, and iPhone left no time to send it.
        if live == nil, RecordingStore.all().contains(where: { $0.end != nil }) { Task { await onFinished() } }
    }

    private func hold() async {
        guard mic != nil, !ending else { return }
        closePiece()
        held = true
        await Band.show(.paused, elapsed)
        tell()
    }

    // MARK: Keeping it

    private func close(_ r: Recording, _ end: Recording.End) async -> Bool {
        do { _ = try await RecordingStore.close(r, end: end); return true } catch { return false }
    }

    /// If this fails the sound itself is still being written. The next save tries again.
    private func save() { if let live { try? RecordingStore.save(live) } }

    private func tell() { onStatus(status) }
}

extension VoiceRecorder: AVAudioRecorderDelegate {
    /// iPhone closed the file by itself: go on in a new piece.
    nonisolated func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
        Task { @MainActor in
            guard mic != nil, !ending else { return }
            closePiece()
            do { try listen() } catch { held = true; await Band.show(.paused, elapsed) }
            tell()
        }
    }
}

/// The band on the lock screen and in the Dynamic Island.
@MainActor
private enum Band {
    private static var shown: Activity<RecordingAttributes>? {
        Activity<RecordingAttributes>.activities.first { $0.activityState == .active || $0.activityState == .stale }
    }

    static func show(_ phase: RecordingAttributes.ContentState.Phase, _ elapsed: TimeInterval) async {
        let content = ActivityContent(state: RecordingAttributes.ContentState(phase: phase, elapsed: elapsed), staleDate: nil)
        if let shown { return await shown.update(content) }
        // Switched off for this app in Settings: it records all the same.
        _ = try? Activity.request(attributes: RecordingAttributes(), content: content, pushType: nil)
    }

    static func saved(_ elapsed: TimeInterval) async {
        let content = ActivityContent(state: RecordingAttributes.ContentState(phase: .saved, elapsed: elapsed), staleDate: nil)
        await shown?.update(content)
        for one in Activity<RecordingAttributes>.activities { await one.end(content, dismissalPolicy: .after(.now + 4)) }
    }

    static func clear() async {
        for one in Activity<RecordingAttributes>.activities { await one.end(nil, dismissalPolicy: .immediate) }
    }
}
