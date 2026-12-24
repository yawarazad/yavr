// Uses YAVR apps on a simulated iPhone or iPad with taps and typing.
// toolchain/ios_check.py builds the apps, installs them and runs these.
import XCTest

final class Touch: XCTestCase {
    let settings = ProcessInfo.processInfo.environment
    lazy var app = XCUIApplication(bundleIdentifier: settings["APP"]!)

    override func setUp() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
    }

    func picture(_ name: String) {
        let file = URL(fileURLWithPath: settings["PICTURES"]!).appendingPathComponent(settings["PHONE"]! + "-" + name + ".png")
        try? XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
    }

    /// Something on the screen with this label, the way VoiceOver would name it.
    func shown(_ label: String, seconds: Double = 40, kinds: [XCUIElement.ElementType] = []) -> XCUIElement {
        let same = NSPredicate { thing, _ in
            guard let thing = thing as? XCUIElementAttributes else { return false }
            return thing.label.range(of: "^(" + label + ")$", options: .regularExpression) != nil
                && (kinds.isEmpty || kinds.contains(thing.elementType))
        }
        let found = app.descendants(matching: .any).matching(same).firstMatch
        XCTAssert(found.waitForExistence(timeout: seconds), "\(label) did not appear.\n" + app.debugDescription)
        return found
    }

    /// Apple's own search for small targets, weak colours, missing names and cut text.
    func audit() throws {
        var problems: [String] = []
        if #available(iOS 17.0, *) {
            try app.performAccessibilityAudit { problem in
                problems.append(problem.compactDescription + " · " + (problem.element?.debugDescription.prefix(300) ?? "?"))
                return true
            }
        }
        for problem in problems { print("AUDIT " + problem.replacingOccurrences(of: "\n", with: " ")) }
        XCTAssert(problems.isEmpty, problems.joined(separator: "\n"))
    }

    let box: [XCUIElement.ElementType] = [.checkBox, .switch]

    func testTasks() throws {
        app.launch()
        shown("New task", seconds: 90, kinds: [.textField]).tap()
        app.typeText("Buy tea")
        picture("typing")
        app.typeText("\n")
        _ = shown("Buy tea", kinds: box)
        app.terminate()
        app.launch()
        shown("Buy tea", kinds: box).tap()
        _ = shown("All done\\.")
        XCUIDevice.shared.orientation = .landscapeLeft
        _ = shown("Buy tea", kinds: box)
        sleep(2)
        picture("turned")
        XCUIDevice.shared.orientation = .portrait
        sleep(2)
        picture("light")
        try audit()
        XCTAssert(brightness() > 0.7, "The light theme is dark")
    }

    /// From 0, black, to 1, white, for the whole screen.
    func brightness() -> Double {
        var pixel = [UInt8](repeating: 0, count: 4)
        let small = CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                              space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        small.interpolationQuality = .high
        small.draw(XCUIScreen.main.screenshot().image.cgImage!, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        return Double(Int(pixel[0]) + Int(pixel[1]) + Int(pixel[2])) / 765
    }

    /// toolchain/ios_check.py chooses the dark theme before this one.
    func testDark() throws {
        app.launch()
        _ = shown("All done\\.", seconds: 90)
        sleep(2)
        picture("dark")
        XCTAssert(brightness() < 0.3, "The dark theme is not dark")
        try audit()
    }

    func testUpdated() {
        app.launch()
        _ = shown("All tasks", seconds: 90)
        _ = shown("All done\\.")
        shown("Remove Buy tea", kinds: [.button]).tap()
        _ = shown("Nothing to do yet\\.")
    }

    func testGame() {
        app.launch()
        shown("Serve", seconds: 90, kinds: [.button]).tap()
        _ = shown("Pause", kinds: [.button])
        _ = shown("Score \\d*[1-9]\\d* .*")
        picture("game")
        XCUIDevice.shared.press(.home)
        sleep(2)
        app.terminate()
        app.launch()
        _ = shown("Score .* Best \\d*[1-9]\\d* .*")
    }
}
