import XCTest

/// Uses the watch app as a finger would, in a simulated Apple Watch. Run by
/// .github/workflows/watch.yml, which keeps the pictures.
@MainActor
final class WatchTest: XCTestCase {
    private let app = XCUIApplication()

    override func setUp() async throws { continueAfterFailure = false }

    private func open(_ state: String...) {
        app.launchArguments = state
        app.launch()
    }
    private func tap(_ name: String, file: StaticString = #filePath, line: UInt = #line) {
        let button = app.buttons[name].firstMatch
        guard button.waitForExistence(timeout: 30) else {
            picture("no \(name)")
            return XCTFail("no \(name) button:\n\(app.debugDescription)", file: file, line: line)
        }
        button.tap()
    }
    private func sees(_ words: String, within wait: TimeInterval = 30, file: StaticString = #filePath, line: UInt = #line) {
        let found = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch.waitForExistence(timeout: wait)
        if !found { picture("no \(words.prefix(12))") }
        XCTAssertTrue(found, "“\(words)” is not on the screen:\n\(app.debugDescription)", file: file, line: line)
    }
    private func picture(_ name: String) {
        try? FileManager.default.createDirectory(atPath: "/tmp/watch-pictures", withIntermediateDirectories: true)
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(filePath: "/tmp/watch-pictures/\(name).png"))
    }

    func testRecordsPausesResumesStopsAndDeletes() {
        open("empty", "voice")
        sees("Nothing waiting")
        picture("1 ready")
        tap("Record")
        let allow = XCUIApplication(bundleIdentifier: "com.apple.Carousel").buttons["Allow"].firstMatch
        if allow.waitForExistence(timeout: 5) { allow.tap() }
        sees("Pause")
        sleep(8)
        picture("2 recording")
        tap("Pause")
        sees("Resume")
        picture("3 paused")
        tap("Resume")
        sees("Pause")
        sleep(3)
        tap("Stop")
        sees("1 waiting")
        picture("4 stopped")

        // Closed in the middle of the next one: what was said is still there.
        tap("Record")
        sees("Pause")
        sleep(6)
        app.terminate()
        open()
        sees("2 waiting")

        tap("2 waiting")
        sees("Today")
        let row = app.cells.firstMatch
        row.swipeLeft()
        tap("Delete")
        sees("It has not reached the web")
        picture("5 delete")
        app.buttons.matching(identifier: "Delete").allElementsBoundByIndex.last?.tap()
        let gone = expectation(for: NSPredicate(format: "count == 1"), evaluatedWith: app.cells)
        wait(for: [gone], timeout: 20)
    }

    func testWaiting() {
        open("empty", "two")
        tap("2 waiting")
        sees("58 min, sending to iPhone")
        sees("1 h 12 min, waiting for the web")
        picture("6 waiting")
    }

    func testNeedsAttention() {
        open("empty", "two", "openphone")
        sees("Open Voice Notes on your iPhone")
        sees("2 recordings are safe on this watch")
        picture("7 open iPhone")
        tap("Record") // whatever is wrong, recording is always possible
        sees("Pause")
        open("empty", "late")
        sees("Waiting more than a day")
        picture("8 late")
    }

    /// The recording is real; how loud the room is, is made up (SelfTest), because a simulated microphone hears nothing.
    func testGoingQuietWarnsAndThenStopsAndSends() {
        open("empty", "quiet")
        tap("Record")
        sees("Quiet for 9 minutes")
        picture("9 going quiet")
        tap("Keep Recording")
        sees("Pause")
        sees("Quiet for 9 minutes")
        sees("1 waiting", within: 90)
    }

    func testCannotStart() {
        open("empty", "nomicrophone")
        tap("Record")
        sees("The microphone is off for Voice Notes")
        picture("10 cannot start")
    }
}
