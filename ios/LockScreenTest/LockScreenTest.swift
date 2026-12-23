import XCTest

/// Locks a simulated iPhone while the app records, and uses the buttons on its lock screen. Run by .github/workflows/ios.yml.
@MainActor
final class LockScreenTest: XCTestCase {
    private var notes = ""
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    func testRecordingFromTheLockScreen() throws {
        continueAfterFailure = true
        let app = XCUIApplication()
        app.launch() // built for the test, it starts recording by itself
        allow("microphone") // unless it has been granted beforehand
        sleep(5)

        XCUIDevice.shared.press(.home)
        sleep(2)
        picture("1 island")

        lock()
        describe("lock screen")
        picture("2 recording")
        allow("band") // the first time, iPhone asks beneath the band whether the app may show it
        press("Pause")
        picture("3 paused")
        press("Resume")
        sleep(8)
        picture("4 recording again")
        press("Pause")
        press("Finish")
        picture("5 saved")
        sleep(8)
        picture("6 cleared")

        XCUIDevice.shared.press(.home)
        note("open the app")
        app.activate()
        sleep(12) // the page collects the recording, if it has not already
        picture("7 app")
    }

    /// The side button, and once more to light the screen up. The test tools have it, without a public name.
    private func lock() {
        for _ in 0..<2 {
            XCUIDevice.shared.perform(NSSelectorFromString("pressLockButton"))
            sleep(2)
        }
    }

    private func allow(_ what: String) {
        let button = springboard.buttons["Allow"].firstMatch
        guard button.waitForExistence(timeout: 3) else { return }
        picture("allow \(what)")
        button.tap()
        sleep(1)
    }

    /// Everything on the screen by name, for finding out why a button was missed.
    private func describe(_ name: String) {
        try? springboard.debugDescription.write(toFile: "/tmp/pictures/\(name).txt", atomically: true, encoding: .utf8)
    }

    private func press(_ name: String) {
        let button = springboard.buttons[name].firstMatch
        guard button.waitForExistence(timeout: 8) else {
            XCTFail("no \(name) button on the lock screen")
            note("no \(name)")
            describe("no \(name)")
            return picture("no \(name)")
        }
        note("press \(name)")
        button.tap()
        note("pressed \(name)")
        sleep(2)
        describe("after \(name)")
    }

    /// Clock times, to lay beside what the app wrote down.
    private func note(_ what: String) {
        notes += "\(Date().formatted(.iso8601.time(includingFractionalSeconds: false))) \(what)\n"
        try? notes.write(toFile: "/tmp/pictures/steps.log", atomically: true, encoding: .utf8)
    }

    private func picture(_ name: String) {
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "/tmp/pictures/\(name).png"))
    }
}
