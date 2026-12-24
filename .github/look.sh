#!/bin/bash
# Temporary: on iOS 27, does iPhone answer an app that asks about notifications before and after the recording test, and after a restart?
xcrun simctl list runtimes
xcodebuild build-for-testing -project ios/VoiceNotes.xcodeproj -scheme VoiceNotes -destination 'generic/platform=iOS Simulator' -derivedDataPath /tmp/sim ONLY_ACTIVE_ARCH=YES 'SWIFT_ACTIVE_COMPILATION_CONDITIONS=DEBUG SELFTEST' 2>&1 | grep -E "error:|BUILD"
bare() { # name, identifier: a tiny app that only asks
  mkdir -p "/tmp/$1.app"
  cat > "/tmp/$1.app/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>$2</string><key>CFBundleExecutable</key><string>bare</string><key>CFBundleName</key><string>$1</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>1</string><key>CFBundleVersion</key><string>1</string><key>MinimumOSVersion</key><string>18.0</string><key>UILaunchScreen</key><dict/></dict></plist>
P
  cat > /tmp/main.swift <<S
import UIKit
import UserNotifications
func say(_ s: String) { let u = URL.documentsDirectory.appending(path: "bare.log"); let o = (try? String(contentsOf: u, encoding: .utf8)) ?? ""; try? (o + "\(Date()) " + s + "\n").write(to: u, atomically: true, encoding: .utf8) }
class D: UIResponder, UIApplicationDelegate {
  func application(_ a: UIApplication, didFinishLaunchingWithOptions o: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    say("asking")
    UNUserNotificationCenter.current().getNotificationSettings { s in
      say("settings \(s.authorizationStatus.rawValue)")
      UNUserNotificationCenter.current().requestAuthorization(options: [.alert]) { ok, e in say("asked \(ok) \(String(describing: e))") }
    }
    return true
  }
}
UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(D.self))
S
  xcrun -sdk iphonesimulator swiftc -target "$(uname -m)-apple-ios18.0-simulator" /tmp/main.swift -o "/tmp/$1.app/bare" 2>&1 | grep error:
  codesign -s - -f "/tmp/$1.app"
}
bare one com.example.bare
bare two com.dannyboyy02-ux.bare
DEVICE=$(xcrun simctl list devices available -j | python3 -c "import json,re,sys; d=json.load(sys.stdin)['devices']; p=[(bool(re.fullmatch(r'iPhone \d+ Pro', x['name'])), k, x['udid']) for k in d if 'iOS' in k for x in d[k] if x['name'].startswith('iPhone')]; print(max(p)[2])")
xcrun simctl bootstatus "$DEVICE" -b > /dev/null
logof() { cat "$(xcrun simctl get_app_container "$DEVICE" "$1" data)/Documents/$2" 2>&1; }
picture() { xcrun simctl io "$DEVICE" screenshot /tmp/look.png > /dev/null 2>&1; sips -Z 700 -s format jpeg /tmp/look.png --out /tmp/look.jpg > /dev/null; echo "PICTURE $1"; base64 -i /tmp/look.jpg | fold -w 4000; echo "END PICTURE"; }
OURS=com.dannyboyy02-ux.voicenotes
xcrun simctl install "$DEVICE" /tmp/one.app; xcrun simctl install "$DEVICE" /tmp/two.app
xcrun simctl install "$DEVICE" /tmp/sim/Build/Products/Debug-iphonesimulator/VoiceNotes.app
xcrun simctl privacy "$DEVICE" grant microphone $OURS
xcrun simctl spawn "$DEVICE" log stream --style compact --level info --predicate 'subsystem CONTAINS[c] "usernotifications"' > /tmp/system.log 2>/dev/null &
ask() { # when: both the tiny app and ours ask, each started afresh
  for n in one:com.example.bare two:com.dannyboyy02-ux.bare; do
    id=${n#*:}; xcrun simctl terminate "$DEVICE" $id 2>/dev/null; rm -f "$(xcrun simctl get_app_container "$DEVICE" $id data)/Documents/bare.log"
    date -u +%T; xcrun simctl launch "$DEVICE" $id; sleep 45; echo "$1 BARE $id"; logof $id bare.log
  done
  xcrun simctl terminate "$DEVICE" $OURS 2>/dev/null; rm -f "$(xcrun simctl get_app_container "$DEVICE" $OURS data)/Documents/reminders.log"
  date -u +%T; xcrun simctl launch "$DEVICE" $OURS reminders; sleep 60; echo "$1 OURS"; logof $OURS reminders.log; uptime; picture "$1"
  for p in usernotificationsd SpringBoard; do sample "$(pgrep -x $p | tail -1)" 1 -file /tmp/sample.txt > /dev/null 2>&1; echo "$1 SAMPLE $p"; grep -iE "notif|semaphore|mutex|lock_wait|dispatch_sync" /tmp/sample.txt | cut -c1-200 | head -25; done
  xcrun simctl terminate "$DEVICE" $OURS
}
try() { mkdir -p /tmp/pictures; xcodebuild test-without-building -project ios/VoiceNotes.xcodeproj -scheme VoiceNotes -destination "id=$DEVICE" -derivedDataPath /tmp/sim -only-testing:LockScreenTest/LockScreenTest/$1 2>&1 | grep -E "error:|Test Case|TEST"; }
ask before
try testRecordingFromTheLockScreen
ask after
echo "== restarted =="; xcrun simctl shutdown "$DEVICE"; xcrun simctl bootstatus "$DEVICE" -b > /dev/null; date -u +%T
xcrun simctl uninstall "$DEVICE" $OURS; xcrun simctl install "$DEVICE" /tmp/sim/Build/Products/Debug-iphonesimulator/VoiceNotes.app
try testReminder
echo "RESTARTED OURS"; logof $OURS reminders.log
echo "SYSTEM"; wc -l /tmp/system.log; grep -E "voicenotes|bare" /tmp/system.log | cut -c1-260 | head -220
exit 0
