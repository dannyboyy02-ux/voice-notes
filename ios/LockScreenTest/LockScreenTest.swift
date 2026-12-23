import XCTest

/// Locks a simulated iPhone while the app records, and uses the buttons on its lock screen. Run by .github/workflows/ios.yml.
@MainActor
final class LockScreenTest: XCTestCase {
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    func testRecordingFromTheLockScreen() throws {
        continueAfterFailure = true
        let app = XCUIApplication()
        app.launch() // built for the test, it starts recording by itself
        let allow = springboard.buttons["Allow"]
        if allow.waitForExistence(timeout: 5) { allow.tap() }
        sleep(5)

        XCUIDevice.shared.press(.home)
        sleep(2)
        picture("1 island")

        lock()
        picture("2 recording")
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

    private func press(_ name: String) {
        let button = springboard.buttons[name].firstMatch
        guard button.waitForExistence(timeout: 8) else {
            XCTFail("no \(name) button on the lock screen")
            try? springboard.debugDescription.write(toFile: "/tmp/pictures/no \(name).txt", atomically: true, encoding: .utf8)
            return picture("no \(name)")
        }
        button.tap()
        sleep(2)
    }

    private func picture(_ name: String) {
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: "/tmp/pictures/\(name).png"))
    }
}
