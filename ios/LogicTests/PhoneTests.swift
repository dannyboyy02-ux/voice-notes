import XCTest

/// The iPhone's side: receiving, checking, sending on. Wherever something goes wrong, the watch must not be told to delete.
final class PhoneTests: XCTestCase {
    private let clock = Clock()
    private let store = InboxStore(root: .scratch())
    private let vault = FakeVault()
    private let carrier = FakeCarrier()
    private let told = Told()
    private var server: FakeServer!
    private var account: Account!
    private var inbox: WatchInbox!
    private var parts = 1

    private final class Told: @unchecked Sendable { var all: [PhoneMessage] = [] }
    private let id = "0d9f6f5e-7a5c-4b43-9a55-1f2d3c4b5a69"
    private let pieces = [Data(repeating: 1, count: 2_500_000), Data(repeating: 2, count: 700_000)]
    private var confirmed: Bool { told.all.contains(.confirmed(id)) }

    override func setUp() async throws {
        server = FakeServer(clock: clock)
        account = Account(vault: vault, web: server, home: URL(string: "https://home.test")!, now: { [clock] in clock.now })
        start()
        try await account.connect(code: "code")
    }

    /// As when iPhone starts the app anew: only what is on disk is known.
    private func start() {
        let count = parts
        inbox = WatchInbox(store: store, server: Server(account: account, web: server, home: URL(string: "https://home.test")!), carrier: carrier, join: { pieces, folder in
            let all = try pieces.reduce(Data()) { try $0 + Data(contentsOf: $1) }
            return try (0..<count).map { n in
                let part = all[(all.count * n / count)..<(all.count * (n + 1) / count)]
                try part.write(to: folder.appending(path: "part\(n + 1).m4a"))
                return Joined(file: "part\(n + 1).m4a", mimeType: "audio/mp4", bytes: part.count, durationMs: 60_000)
            }
        }, tell: { [told] in told.all.append($0) }, now: { [clock] in clock.now })
    }

    private var list: [Piece] {
        get throws {
            try pieces.map { data in
                let file = URL.scratch()
                try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
                try data.write(to: file)
                return Piece(bytes: data.count, sha256: try Fingerprint.of(file))
            }
        }
    }
    private func finish() async throws { await inbox.handle(.message(.finished(id: id, startedAt: clock.now, timeZone: "America/New_York", pieces: try list))) }
    private func chunk(_ s: Stretch, damaged: Bool = false) async throws {
        let file = URL.scratch()
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try (damaged ? Data(count: s.bytes) : Data(pieces[s.piece][s.offset..<(s.offset + s.bytes)])).write(to: file)
        await inbox.handle(.chunk(file, id: id, s))
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }
    private func arrive() async throws {
        for s in Stretch.all(in: try list).shuffled() { try await chunk(s) }
        try await finish()
    }
    /// iPhone carries out the uploads that are waiting.
    private func carry() async throws {
        while !carrier.uploads.isEmpty {
            let u = carrier.uploads.removeFirst()
            await inbox.handle(.uploaded(name: u.name, status: try await server.upload(u)))
        }
    }

    func testArrivesInAnyOrderAndIsConfirmedOnlyOnceTheServerHasIt() async throws {
        try await finish()
        for s in Stretch.all(in: try list).reversed() { try await chunk(s); try await chunk(s) }
        XCTAssertEqual(told.all, [.received(id)])
        XCTAssertEqual(carrier.uploads.count, 1)
        var waiting = await inbox.waiting()
        XCTAssertEqual(waiting.map(\.state), ["uploading"])
        try await carry()
        XCTAssertEqual(told.all, [.received(id), .confirmed(id)])
        let row = await server.rows[0], files = await server.files, kicks = await server.kicks
        XCTAssertEqual(files["owner/\(id).m4a"], pieces[0] + pieces[1])
        XCTAssertEqual(row["storage_path"] as? String, "owner/\(id).m4a")
        XCTAssertEqual(row["time_zone"] as? String, "America/New_York")
        XCTAssertEqual(row["started_at"] as? String, "2027-01-15T08:00:00.000Z")
        XCTAssertEqual(row["bytes"] as? Int, 3_200_000)
        XCTAssertEqual(kicks, 1)
        waiting = await inbox.waiting()
        XCTAssertEqual(waiting, [])
        XCTAssertFalse(FileManager.default.fileExists(atPath: store.folder(id).path))
    }

    func testMissingAndDamagedStretchesAreAskedForAgain() async throws {
        let all = Stretch.all(in: try list)
        try await finish()
        for s in all.dropFirst() { try await chunk(s) }
        await inbox.handle(.message(.waiting([id])))
        XCTAssertEqual(told.all, [.resend(id: id, [all[0]])])
        try await chunk(all[0], damaged: true)
        XCTAssertEqual(told.all.last, .resend(id: id, all.filter { $0.piece == 0 }))
        for s in all where s.piece == 0 { try await chunk(s) }
        try await carry()
        XCTAssertTrue(confirmed)
    }

    func testCarriesOnAfterBeingClosedAtAnyPoint() async throws {
        for s in Stretch.all(in: try list) { try await chunk(s); start() }
        try await finish()
        start()
        await inbox.handle(.look)
        XCTAssertEqual(carrier.started, 1) // the one under way is not started a second time
        let u = carrier.uploads.removeFirst()
        _ = try await server.upload(u)
        await server.set(offline: true)
        await inbox.handle(.uploaded(name: u.name, status: 200))
        XCTAssertFalse(confirmed)
        start()
        await server.set(offline: false)
        await inbox.handle(.look)
        XCTAssertTrue(confirmed)
        XCTAssertEqual(carrier.started, 1)
    }

    func testALateStretchOrALostAnswerAfterConfirming() async throws {
        try await arrive()
        try await carry()
        told.all = []
        try await chunk(Stretch.all(in: try list)[0])
        await inbox.handle(.message(.waiting([id])))
        try await finish()
        XCTAssertEqual(told.all, [.confirmed(id), .confirmed(id), .confirmed(id)])
        XCTAssertTrue(store.all().isEmpty)
    }

    func testAnUnknownRecordingIsNeverConfirmed() async {
        await inbox.handle(.message(.waiting([id, "../../Documents"])))
        XCTAssertEqual(told.all, [.resend(id: id, [])])
    }

    func testAnAppInstalledAnewDoesNotUploadOverWhatTheServerHas() async throws {
        try await arrive()
        try await carry()
        try FileManager.default.removeItem(at: store.root)
        told.all = []
        try await arrive()
        XCTAssertEqual(carrier.started, 1)
        XCTAssertTrue(confirmed)
        let ids = await server.ids
        XCTAssertEqual(ids, [id])
    }

    func testLongMeetingsBecomePartsAndNeedEveryOneOfThem() async throws {
        parts = 2
        start()
        try await arrive()
        XCTAssertEqual(carrier.uploads.count, 2)
        let first = carrier.uploads.removeFirst()
        await inbox.handle(.uploaded(name: first.name, status: try await server.upload(first)))
        XCTAssertFalse(confirmed)
        try await carry()
        XCTAssertTrue(confirmed)
        let rows = await server.rows
        XCTAssertEqual(rows.map { $0["part"] as? Int }, [1, 2])
        XCTAssertEqual(rows[1]["started_at"] as? String, "2027-01-15T08:01:00.000Z")
        let second = Incoming.partId(id, 2)
        XCTAssertEqual(rows[1]["id"] as? String, second)
        XCTAssertNotNil(UUID(uuidString: second))
        XCTAssertNotEqual(second, id)
    }

    func testASignInThatRanOutIsRenewedAndTheUploadStartedAgain() async throws {
        try await arrive()
        clock.now += 7200
        try await carry()
        XCTAssertTrue(confirmed)
        XCTAssertEqual(carrier.started, 2)
    }

    /// iPhone starts the app because an upload ended, and the app looks around before it hears which.
    func testAnUploadThatEndedJustBeforeALookIsNotLost() async throws {
        try await arrive()
        let first = carrier.uploads.removeFirst()
        let status = try await server.upload(first)
        start()
        await inbox.handle(.look)
        await inbox.handle(.uploaded(name: first.name, status: status))
        XCTAssertTrue(confirmed)
        XCTAssertTrue(carrier.uploads.isEmpty) // the one started for nothing is stopped
        let ids = await server.ids
        XCTAssertEqual(ids, [id])
    }

    func testEveryUploadThatOutlivedItsSignInIsStartedAgain() async throws {
        parts = 2
        start()
        try await arrive()
        clock.now += 7200
        let both = carrier.uploads
        carrier.uploads = []
        for u in both { await inbox.handle(.uploaded(name: u.name, status: try await server.upload(u))) }
        XCTAssertEqual(carrier.uploads.count, 2)
        try await carry()
        XCTAssertTrue(confirmed)
    }

    func testWhatArrivedJustBeforeTheAppWasClosedIsDealtWithTheNextTime() async throws {
        for s in Stretch.all(in: try list) {
            let file = URL.scratch()
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(pieces[s.piece][s.offset..<(s.offset + s.bytes)]).write(to: file)
            try store.keep(.chunk(id: id, s), file)
        }
        try store.keep(.finished(id: id, startedAt: clock.now, timeZone: "UTC", pieces: try list))
        start()
        await inbox.handle(.look)
        XCTAssertTrue(store.arrived().isEmpty)
        try await carry()
        XCTAssertTrue(confirmed)
    }

    func testOpeningTheAppAsksForWhatNeverCame() async throws {
        let all = Stretch.all(in: try list)
        try await finish()
        for s in all.dropLast() { try await chunk(s) }
        await inbox.handle(.look)
        XCTAssertEqual(told.all, [.resend(id: id, [all.last!])])
    }

    func testARefusedSignInKeepsEverythingAndSaysSo() async throws {
        try await arrive()
        clock.now += 7200
        await server.set(refuseRefresh: true)
        try await carry()
        XCTAssertFalse(confirmed)
        let waiting = await inbox.waiting()
        XCTAssertEqual(waiting.map(\.problem), ["Not connected"])
        await server.set(refuseRefresh: false)
        try await account.connect(code: "code")
        await inbox.handle(.look)
        try await carry()
        XCTAssertTrue(confirmed)
    }

    func testARefusalWithAGoodSignInIsShownAndNotRepeated() async throws {
        try await arrive()
        let u = carrier.uploads.removeFirst()
        await inbox.handle(.uploaded(name: u.name, status: 403))
        XCTAssertTrue(carrier.uploads.isEmpty)
        XCTAssertFalse(confirmed)
        let waiting = await inbox.waiting()
        XCTAssertEqual(waiting.map(\.problem), ["The server did not answer as it should (403)."])
    }

    func testAServerInTroubleIsTriedAgainLater() async throws {
        try await arrive()
        let u = carrier.uploads.removeFirst()
        await inbox.handle(.uploaded(name: u.name, status: 503))
        XCTAssertEqual(carrier.uploads.first?.notBefore, clock.now + 600)
        XCTAssertFalse(confirmed)
        await server.set(failRows: 1)
        try await carry()
        XCTAssertFalse(confirmed)
        XCTAssertEqual(carrier.wakes, [clock.now + 600])
        await inbox.handle(.look)
        XCTAssertTrue(confirmed)
    }

    func testWithoutAConnectionTheUploadIsLeftWaitingForOne() async throws {
        await server.set(offline: true)
        try await arrive()
        XCTAssertEqual(carrier.uploads.count, 1)
        XCTAssertFalse(confirmed)
        await server.set(offline: false)
        try await carry()
        XCTAssertTrue(confirmed)
    }

    func testDeletedOnTheWatchMeansNotSent() async throws {
        try await arrive()
        await inbox.handle(.message(.discarded(id)))
        XCTAssertTrue(carrier.uploads.isEmpty)
        XCTAssertTrue(store.all().isEmpty)
        try await chunk(Stretch.all(in: try list)[0])
        XCTAssertTrue(store.all().isEmpty)
        let ids = await server.ids
        XCTAssertEqual(ids, [])
    }

    func testJoiningThatFailsKeepsThePieces() async throws {
        inbox = WatchInbox(store: store, server: Server(account: account, web: server, home: URL(string: "https://home.test")!), carrier: carrier,
                           join: { _, _ in throw CocoaError(.fileReadCorruptFile) }, tell: { [told] in told.all.append($0) })
        try await arrive()
        XCTAssertFalse(confirmed)
        XCTAssertNotNil(store.load(id)?.problem)
        start()
        await inbox.handle(.look)
        try await carry()
        XCTAssertTrue(confirmed)
    }

    // MARK: Signing in

    func testACodeThatIsUsedUpChangesNothing() async throws {
        let before = vault.data
        do { try await account.connect(code: "old"); XCTFail() } catch { XCTAssertEqual(error as? Account.Problem, .server(403)) }
        XCTAssertEqual(vault.data, before)
        try await account.forget()
        do { _ = try await account.signIn(); XCTFail() } catch { XCTAssertEqual(error as? Account.Problem, .notConnected) }
    }

    func testTwoWhoAskAtOnceShareOneRefresh() async throws {
        clock.now += 7200
        async let a = account.signIn(), b = account.signIn(), c = account.signIn()
        let all = try await [a, b, c]
        XCTAssertEqual(Set(all.map(\.accessToken)).count, 1)
        let refreshes = await server.refreshes
        XCTAssertEqual(refreshes, 1)
    }

    func testSigningOutDuringARefreshStands() async throws {
        clock.now += 7200
        let asking = Task { try await account.signIn() }
        await Task.yield()
        try await account.forget()
        _ = try? await asking.value
        XCTAssertNil(vault.data)
    }

    func testALockedKeychainIsNotTakenForSignedOut() async throws {
        vault.locked = true
        do { _ = try await account.signIn(); XCTFail() } catch { XCTAssertNil(error as? Account.Problem) }
        vault.locked = false
        _ = try await account.signIn()
    }

    func testARevokedTokenIsRenewedOnce() async throws {
        try await arrive()
        let u = carrier.uploads.removeFirst()
        _ = try await server.upload(u)
        await server.endSessions()
        await inbox.handle(.uploaded(name: u.name, status: 200))
        XCTAssertTrue(confirmed)
    }

    // MARK: AAC

    func testCutsAacBetweenFrames() {
        func frame(_ length: Int) -> Data {
            Data([0xFF, 0xF1, 0x50, 0x40 | UInt8(length >> 11), UInt8(length >> 3 & 0xFF), UInt8(length & 7) << 5 | 0x1F, 0xFC]) + Data(count: length - 7)
        }
        let sound = (0..<1000).reduce(Data()) { d, n in d + frame(100 + n % 50) }
        let whole = Adts.stretches(of: sound, largest: .max)
        XCTAssertEqual(whole, [.init(bytes: 0..<sound.count, milliseconds: 23_219)])
        let cut = Adts.stretches(of: sound + frame(140).prefix(60), largest: 50_000)
        XCTAssertEqual(cut.map(\.bytes.lowerBound).dropFirst(), cut.map(\.bytes.upperBound).dropLast())
        XCTAssertEqual(cut.last?.bytes.upperBound, sound.count + 60)
        XCTAssertTrue(cut.allSatisfy { $0.bytes.count <= 50_060 && sound[$0.bytes.lowerBound] == 0xFF })
        XCTAssertEqual(Double(cut.reduce(0) { $0 + $1.milliseconds }), 23_219, accuracy: 5)
    }
}
