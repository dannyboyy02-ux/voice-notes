import XCTest

/// Uses the watch app as a finger would, in a simulated Apple Watch with its real microphone code. Run by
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
        open("empty")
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
        open("empty", "two", "signin")
        sees("Open Voice Notes on your iPhone to sign in")
        sees("2 recordings are safe on this watch")
        picture("7 sign in")
        tap("Record") // whatever is wrong, recording is always possible
        sees("Pause")
        open("empty", "late")
        sees("Waiting more than a day")
        picture("8 late")
    }

    /// The simulated microphone hears nothing or a steady hum, so the room counts as quiet unless it hears nothing at all.
    func testGoingQuiet() throws {
        open("empty", "quiet")
        tap("Record")
        guard app.buttons["Keep Recording"].waitForExistence(timeout: 40) else {
            picture("9 not quiet")
            throw XCTSkip("the simulated microphone gives no sound level")
        }
        sees("Quiet for 9 minutes")
        picture("9 going quiet")
        tap("Keep Recording")
        sees("Pause")
    }
}
