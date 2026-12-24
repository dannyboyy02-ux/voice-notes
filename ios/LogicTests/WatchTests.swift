import XCTest

/// The watch's side: recording, keeping, and handing over.
@MainActor
final class WatchTests: XCTestCase {
    private var store: WatchStore!
    private var mic = FakeMicrophone()
    private var clock = Clock()
    private var free = 10_000_000_000
    private var taps = 0

    override func setUp() async throws { store = WatchStore(root: .scratch()) }

    private func recorder() -> WatchRecorder {
        let r = WatchRecorder(store: store, mic: mic, now: { [clock] in clock.now }, space: { [unowned self] in free })
        r.tap = { [unowned self] in taps += 1 }
        return r
    }

    /// Lets time pass, with sound being written as the real microphone does. Speech, unless told otherwise: loud, with gaps.
    private func run(_ r: WatchRecorder, _ seconds: Double, level: Double?? = .none, writes: Bool = true) async {
        for n in 0..<Int(seconds / WatchRecorder.beat) {
            mic.level = level ?? (n % 4 == 0 ? -60 : -20)
            clock.now += WatchRecorder.beat
            if writes { mic.record(WatchRecorder.beat) }
            await r.tick()
        }
    }

    func testPausesAndResumesInPieces() async throws {
        let r = recorder()
        await r.start()
        XCTAssertEqual(r.phase, .recording)
        await run(r, 60)
        XCTAssertEqual(clock.now.timeIntervalSince(r.clockStart), 60, accuracy: 1)
        r.pause()
        XCTAssertEqual(r.phase, .paused(byWatch: false))
        XCTAssertTrue(mic.released)
        clock.now += 300
        r.resume()
        await run(r, 30)
        XCTAssertEqual(r.elapsed, 90, accuracy: 0.6)
        await r.stop()
        XCTAssertEqual(r.phase, .ready)
        let kept = try XCTUnwrap(store.all().first)
        XCTAssertEqual(kept.pieces, 2)
        XCTAssertNotNil(kept.finishedAt)
        XCTAssertEqual(store.bytes(kept), 90 * 6000)
        XCTAssertEqual(WaitingRecording.all(in: store).first?.words, "2 min, sending to iPhone")
    }

    func testAStrayTapIsDroppedOnlyWhenTheOwnerStopsIt() async {
        var r = recorder()
        await r.start()
        await run(r, 1)
        await r.stop()
        XCTAssertTrue(store.all().isEmpty)
        r = recorder()
        await r.start()
        await run(r, 3)
        await r.stop()
        XCTAssertEqual(store.all().count, 1)
    }

    func testACallPausesAndTapsTheWrist() async {
        let r = recorder()
        await r.start()
        await run(r, 10)
        r.interrupted()
        XCTAssertEqual(r.phase, .paused(byWatch: true))
        XCTAssertEqual(taps, 1)
        r.resume()
        XCTAssertEqual(r.phase, .recording)
    }

    func testAMicrophoneThatWritesNothingIsNotShownAsRecording() async {
        let r = recorder()
        await r.start()
        await run(r, 10)
        await run(r, 6, writes: false)
        XCTAssertEqual(r.phase, .paused(byWatch: true))
        XCTAssertEqual(r.elapsed, 10, accuracy: 0.1)
    }

    func testStopsAfterTenQuietMinutesAndWarnsAMinuteBefore() async {
        let r = recorder()
        await r.start()
        await run(r, 60)
        await run(r, 539, level: -70)
        XCTAssertNil(r.quietStop)
        await run(r, 2, level: -70)
        XCTAssertNotNil(r.quietStop)
        XCTAssertEqual(taps, 1)
        r.keepRecording()
        XCTAssertNil(r.quietStop)
        await run(r, 599, level: -70)
        XCTAssertEqual(r.phase, .recording)
        await run(r, 2, level: -70)
        XCTAssertEqual(r.phase, .ready)
        XCTAssertNotNil(store.all().first?.finishedAt)
    }

    func testNoSoundArrivingNeverCountsAsQuiet() async {
        let r = recorder()
        await r.start()
        await run(r, 700, level: .some(nil))
        XCTAssertEqual(r.phase, .recording)
    }

    func testSaysWhyItDoesNotStart() async {
        let r = recorder()
        mic.isAllowed = false
        await r.start()
        XCTAssertEqual(r.problem, .notAllowed)
        mic.isAllowed = true
        free = 50_000_000
        await r.start()
        XCTAssertEqual(r.problem, .noSpace)
        free = 10_000_000_000
        mic.fails = true
        await r.start()
        XCTAssertEqual(r.problem, .noSound)
        XCTAssertEqual(r.phase, .ready)
        XCTAssertTrue(store.all().isEmpty)
        mic.fails = false
        await r.start()
        XCTAssertNil(r.problem)
        XCTAssertEqual(r.phase, .recording)
    }

    func testEndsWhatItHasWhenTheWatchIsFull() async {
        let r = recorder()
        await r.start()
        await run(r, 30)
        free = 1_000_000
        await run(r, 31)
        XCTAssertEqual(r.phase, .ready)
        XCTAssertEqual(r.problem, .noSpace)
        XCTAssertEqual(store.all().count, 1)
    }

    func testAnHourSurvivesACrashAlthoughItsLengthWasNeverNoted() async throws {
        let r = WatchRecording(pieces: 1)
        try store.save(r)
        try Data(count: 20_000_000).write(to: store.piece(r.id, 0))
        XCTAssertEqual(recorder().phase, .ready)
        let kept = try XCTUnwrap(store.recording(r.id))
        XCTAssertNotNil(kept.finishedAt)
        XCTAssertEqual(kept.elapsed, 0)
        XCTAssertEqual(WaitingRecording.all(in: store).first?.words, "56 min, sending to iPhone")
    }

    func testAPausedRecordingCanBeGoneOnWithAfterACrash() async throws {
        try store.save(WatchRecording(paused: true, elapsed: 100, pieces: 1))
        let r = recorder()
        XCTAssertEqual(r.phase, .paused(byWatch: false))
        r.resume()
        await run(r, 10)
        await r.stop()
        XCTAssertEqual(store.all().first?.elapsed ?? 0, 110, accuracy: 0.1)
    }

    func testTheButtonOnTheWatchFaceAlwaysEndsUpRecording() async {
        var r = recorder()
        await r.record()
        XCTAssertEqual(r.phase, .recording)
        await run(r, 10)
        await r.record() // pressed again: the same recording goes on
        await run(r, 10)
        XCTAssertEqual(r.elapsed, 20, accuracy: 0.6)
        r.pause()
        clock.now += 3600
        await r.record()
        XCTAssertEqual(r.phase, .recording)
        await run(r, 10)
        XCTAssertEqual(store.all().count, 1)
        r.pause()

        // Forgotten until the next day, also with the app closed meanwhile: kept, and not mixed with today's.
        clock.now += 86_400
        r = recorder()
        await r.record()
        XCTAssertEqual(r.phase, .recording)
        XCTAssertEqual(r.elapsed, 0, accuracy: 0.6)
        XCTAssertEqual(store.all().count, 2)
        XCTAssertEqual(store.all().first?.elapsed ?? 0, 30, accuracy: 0.6)
        XCTAssertNotNil(store.all().first?.finishedAt)
        await run(r, 10)
        await r.stop()

        free = 0
        await r.record()
        XCTAssertEqual(r.problem, .noSpace)
    }

    func testAttention() {
        let old = WaitingRecording(id: "a", startedAt: .now, length: 60, finishedAt: .now - 90_000, onPhone: true)
        XCTAssertEqual(Attention.about([], needsOpening: true), .none)
        XCTAssertEqual(Attention.about([old], needsOpening: true), .openPhone)
        XCTAssertEqual(Attention.about([old], needsOpening: false), .late)
        XCTAssertEqual(old.words, "1 min, waiting for the web")
    }

    // MARK: Handing over

    func testSendsFullStretchesWhileStillRecording() async throws {
        let channel = FakeChannel()
        let outbox = Outbox(store: store, channel: channel)
        let r = recorder()
        r.send = { await outbox.flush() }
        await r.start()
        await run(r, 400) // 2.4 million bytes
        XCTAssertEqual(channel.stretches, [.init(piece: 0, offset: 0, bytes: Stretch.size), .init(piece: 0, offset: Stretch.size, bytes: Stretch.size)])
        r.pause()
        r.resume()
        await run(r, 10)
        await r.stop()
        let sent = channel.stretches
        XCTAssertEqual(sent, Stretch.all(in: [Piece(bytes: 2_400_000, sha256: ""), Piece(bytes: 60_000, sha256: "")]))
        guard case .finished(_, _, _, let pieces) = channel.messages.last else { return XCTFail("not announced") }
        XCTAssertEqual(pieces.map(\.bytes), [2_400_000, 60_000])
        await outbox.flush()
        XCTAssertEqual(channel.stretches.count, sent.count)
    }

    func testDeletesOnlyWhatIsConfirmed() async throws {
        let channel = FakeChannel()
        let outbox = Outbox(store: store, channel: channel)
        let r = recorder()
        await r.start()
        await run(r, 60)
        let id = try XCTUnwrap(store.all().first?.id)
        await outbox.hear(.confirmed(id)) // still recording: cannot be meant
        XCTAssertTrue(store.exists(id))
        await r.stop()
        await outbox.flush()
        await outbox.hear(.received(id))
        XCTAssertTrue(store.exists(id))
        XCTAssertTrue(store.sending(id).onPhone)
        await outbox.hear(.confirmed(UUID().uuidString.lowercased()))
        await outbox.hear(.confirmed("../\(id)"))
        XCTAssertTrue(store.exists(id))
        await outbox.hear(.confirmed(id))
        XCTAssertFalse(store.exists(id))
    }

    func testAnswersWhatIsAskedForAgainAndGivesUpAfterAFewRounds() async throws {
        let channel = FakeChannel()
        let outbox = Outbox(store: store, channel: channel)
        let r = recorder()
        await r.start()
        await run(r, 60)
        await r.stop()
        await outbox.flush()
        let id = try XCTUnwrap(store.all().first?.id)
        let one = Stretch(piece: 0, offset: 0, bytes: 360_000)
        channel.underway = [.chunk(id: id, one)]
        await outbox.hear(.resend(id: id, [one])) // on its way already
        XCTAssertEqual(channel.stretches.count, 1)
        channel.underway = []
        await outbox.hear(.resend(id: id, [one, Stretch(piece: 7, offset: 0, bytes: 5)]))
        XCTAssertEqual(channel.stretches.count, 2)
        await outbox.hear(.resend(id: id, [])) // the iPhone has never heard of it
        XCTAssertEqual(channel.messages.suffix(1), [.waiting([id])])

        var asked = 0
        for _ in 0..<20 {
            let before = channel.messages.count
            await outbox.transferred(.scratch(), .chunk(id: id, one))
            if channel.messages.count > before { asked += 1; await outbox.hear(.resend(id: id, [one])) }
        }
        XCTAssertLessThan(asked, 6)
        let messages = channel.messages.count
        await outbox.ask()
        await outbox.hear(.resend(id: id, []))
        XCTAssertEqual(channel.messages.count, messages) // nor does an iPhone that cannot keep anything set off an endless exchange
        await outbox.ask(byOwner: true)
        XCTAssertEqual(channel.messages.last, .waiting([id]))
    }

    func testDeletingOnTheWatchTellsTheiPhone() async throws {
        let channel = FakeChannel()
        let outbox = Outbox(store: store, channel: channel)
        let r = WatchRecording(pieces: 1, finishedAt: .now)
        try store.save(r)
        channel.isOpen = false
        await outbox.discard(r.id)
        XCTAssertFalse(store.exists(r.id))
        XCTAssertTrue(channel.messages.isEmpty)
        channel.isOpen = true
        await outbox.flush()
        await outbox.flush()
        XCTAssertEqual(channel.messages, [.discarded(r.id)])
    }

    func testMessagesSurviveTheJourney() {
        let all: [WatchMessage] = [.chunk(id: "a", Stretch(piece: 1, offset: 2, bytes: 3)), .waiting(["a"]), .discarded("b"),
                                   .finished(id: "a", startedAt: Date(timeIntervalSince1970: 1_800_000_000.25), timeZone: "UTC", pieces: [Piece(bytes: 1, sha256: "x")])]
        for m in all { XCTAssertEqual(Wire.unpack(Wire.pack(m), as: WatchMessage.self), m) }
        XCTAssertNil(Wire.unpack(["v": 2, "message": Data()], as: WatchMessage.self))
        XCTAssertNil(Wire.unpack(nil, as: PhoneMessage.self))
    }
}
