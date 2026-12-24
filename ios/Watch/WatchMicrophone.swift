import AVFoundation

/// The microphone, with the same sound settings as the iPhone app. With the audio background mode it carries on when
/// the wrist is lowered.
@MainActor
final class WatchMicrophone: NSObject, Microphone {
    /// A call, Siri or a fault took the microphone.
    var interrupted: () -> Void = {}
    var beat: () async -> Void = {}

    private var recorder: AVAudioRecorder?
    private var clock: Timer?
    private let session = AVAudioSession.sharedInstance()

    override init() {
        super.init()
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(sessionInterrupted), name: AVAudioSession.interruptionNotification, object: nil)
        center.addObserver(self, selector: #selector(sessionLost), name: AVAudioSession.mediaServicesWereResetNotification, object: nil)
    }

    func allowed() async -> Bool {
        #if SELFTEST
        if SelfTest.microphoneOff { return false }
        #endif
        return await AVAudioApplication.requestRecordPermission()
    }

    func start(_ file: URL) throws {
        try session.setCategory(.record)
        // Without this the taps on the wrist may be held back while recording.
        try? session.setAllowHapticsAndSystemSoundsDuringRecording(true)
        try session.setActive(true)
        let new = try AVAudioRecorder(url: file, settings: [
            AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44_100, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 48_000,
        ])
        new.isMeteringEnabled = true
        new.delegate = self
        guard new.record() else { throw CocoaError(.fileWriteUnknown) }
        recorder = new
        clock?.invalidate()
        let timer = Timer(timeInterval: WatchRecorder.beat, repeats: true) { [weak self] _ in Task { @MainActor in await self?.beat() } }
        timer.tolerance = 0.1
        RunLoop.main.add(timer, forMode: .common)
        clock = timer
    }

    var time: TimeInterval { recorder?.currentTime ?? 0 }

    var level: Double? {
        #if SELFTEST
        if let level = SelfTest.level { return level }
        #endif
        recorder?.updateMeters()
        // The floor of the meter means that no sound is arriving, not that the room is quiet.
        return recorder.map { Double($0.averagePower(forChannel: 0)) }.flatMap { $0 > -120 ? $0 : nil }
    }

    func stop() {
        clock?.invalidate()
        clock = nil
        recorder?.delegate = nil
        recorder?.stop()
        recorder = nil
    }

    func letGo() { try? session.setActive(false, options: .notifyOthersOnDeactivation) }

    @objc nonisolated private func sessionInterrupted(_ note: Notification) {
        guard (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init) == .began else { return }
        Task { @MainActor in interrupted() }
    }

    @objc nonisolated private func sessionLost(_ note: Notification) { Task { @MainActor in interrupted() } }
}

extension WatchMicrophone: AVAudioRecorderDelegate {
    /// The watch closed the file by itself.
    nonisolated func audioRecorderDidFinishRecording(_ recorder: AVAudioRecorder, successfully flag: Bool) {
        let closed = ObjectIdentifier(recorder)
        Task { @MainActor in if let now = self.recorder, ObjectIdentifier(now) == closed { interrupted() } }
    }
}
