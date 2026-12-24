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

    /// From the list of what waits, with a recording paused, and with one running: a press always ends with a recording running.
    func testWhatTheButtonOnTheWatchFaceOpens() {
        putTheButtonOnTheFace()
        open("empty", "two")
        tap("2 waiting")
        sees("58 min, sending to iPhone")
        press("slot2")
        sees("Pause")
        tap("Pause")
        sees("Resume")
        press("slot2")
        sees("Pause")
        press("slot2") // it was recording already: the same recording goes on
        sees("Pause")
        tap("Stop")
        sees("3 waiting")
    }

    /// Puts the button on the simulated watch's own face, as an owner would, and presses it there.
    func testPressedOnTheWatchFace() {
        putTheButtonOnTheFace()
        open("empty")
        sees("Nothing waiting")
        app.terminate()
        press("slot2") // the app was closed
        sees("Pause")
        sleep(3) // stopped within two seconds it is a stray tap, and not kept
        picture("13 pressed, app closed")
        tap("Stop")
        sees("1 waiting")
        press("top-left") // the app is open, out of sight
        sees("Pause")
        sleep(3)
        picture("14 pressed, app in the background")
        tap("Stop")
        sees("2 waiting")
    }

    /// The very first press: the watch asks for the microphone, and after Allow it records without a second press.
    func testTheFirstPressAsksForTheMicrophone() {
        putTheButtonOnTheFace()
        for (answer, then) in [("Don", "The microphone is off for Voice Notes"), ("Allow", "Pause")] {
            app.resetAuthorizationStatus(for: .microphone)
            app.terminate()
            press("slot2")
            let button = face.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", answer)).firstMatch
            let asked = button.waitForExistence(timeout: 30)
            note("15 asked, \(answer)")
            XCTAssertTrue(asked, "the watch did not ask for the microphone:\n\(face.debugDescription)")
            button.tap()
            sees(then)
            picture("16 after \(answer)")
        }
        tap("Stop")
    }

    private let face = XCUIApplication(bundleIdentifier: "com.apple.Carousel")
    private func button(_ place: String) -> XCUIElement {
        face.descendants(matching: .any).matching(NSPredicate(format: "identifier == %@ AND label != ''", place)).firstMatch
    }

    /// `place` is what the Infograph face calls it: "slot2" is round, "top-left" is the corner.
    private func press(_ place: String, file: StaticString = #filePath, line: UInt = #line) {
        if app.state == .runningForeground { XCUIDevice.shared.press(.home) }
        sleep(3) // the face slides in
        guard button(place).waitForExistence(timeout: 30) else {
            note("no button on the face")
            return XCTFail("the button is not on the watch face", file: file, line: line)
        }
        // The middle of a corner's box is the edge of the dial, where a press does nothing.
        let spot = place == "slot2" ? 0.5 : 0.3
        button(place).coordinate(withNormalizedOffset: CGVector(dx: spot, dy: spot)).tap()
    }

    /// Adds an Infograph face with the button in its top left corner and its right dial, unless there is one already.
    private func putTheButtonOnTheFace() {
        open("empty") // an app just installed is not in the watch's list of buttons at once
        sees("Nothing waiting")
        app.terminate()
        sleep(2)
        if button("slot2").exists, button("top-left").exists { return }
        middle.press(forDuration: 2)
        for _ in 0..<10 where !face.staticTexts["New"].exists { face.swipeLeft(); sleep(1) }
        middle.tap()
        choose(face.buttons["Data Rich"])
        if #available(watchOS 27, *) {
            choose(face.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'GET-Infograph-'")).firstMatch)
        } else {
            // Two taps: Get turns into Add, and only then is the list left.
            choose(face.cells.matching(NSPredicate(format: "label == 'Infograph' OR label BEGINSWITH 'Infograph,'")).firstMatch.buttons["Add"].firstMatch)
        }
        sleep(3)
        note("11 face added")
        for place in ["Top Left complication", "Sub-dial Right complication"] {
            let spot = face.buttons[place].firstMatch
            let there = spot.waitForExistence(timeout: 30)
            if !there { note("no \(place)") }
            XCTAssertTrue(there, "no \(place):\n\(face.debugDescription)")
            for _ in 0..<5 where spot.frame.midX > face.frame.maxX { face.swipeLeft(); sleep(1) }
            spot.tap()
            choose(face.cells["AppGroupCell -- Voice Notes"])
            // The only one; in a corner it has no name here.
            choose(face.cells.matching(NSPredicate(format: "identifier BEGINSWITH 'ComplicationListCell'")).firstMatch)
            // Not looked for by name: a watch just set up shows the button some time before it knows what it is called.
            let chosen = expectation(for: NSPredicate(format: "NOT value BEGINSWITH 'Off'"), evaluatedWith: spot)
            wait(for: [chosen], timeout: 20)
        }
        for _ in 0..<2 { XCUIDevice.shared.press(.home); sleep(2) }
        XCTAssertTrue(button("slot2").waitForExistence(timeout: 30), "the button is not on the watch face:\n\(face.debugDescription)")
        note("12 button on the face")
    }

    private var middle: XCUICoordinate { face.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)) }

    /// Moves the list until it is well in sight, and taps it. Slowly, and held at the end: a list that still coasts
    /// runs past what is looked for, and swallows the tap.
    private func choose(_ wanted: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        sleep(2)
        for _ in 0..<20 {
            if wanted.exists, (face.frame.height * 0.3...face.frame.height * 0.85).contains(wanted.frame.midY) {
                wanted.tap()
                if wanted.waitForNonExistence(timeout: 5) { return }
            } else {
                face.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.85))
                    .press(forDuration: 0.05, thenDragTo: face.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45)), withVelocity: .slow, thenHoldForDuration: 0.3)
            }
        }
        note("not found")
        XCTFail("\(wanted) is not in the list:\n\(face.debugDescription)", file: file, line: line)
    }

    private func note(_ name: String) {
        picture(name)
        try? face.debugDescription.write(toFile: "/tmp/watch-pictures/\(name).txt", atomically: true, encoding: .utf8)
    }

    func testCannotStart() {
        open("empty", "nomicrophone")
        tap("Record")
        sees("The microphone is off for Voice Notes")
        picture("10 cannot start")
    }
}
