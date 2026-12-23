#!/bin/bash
# Runs the app in a simulator, sends it out of sight while it records, and reports what the recorder did.
# Usage: selftest.sh <VoiceNotes.app> <folder for pictures>
set -u
# Each simulator command gets three minutes at most, and says so when it is stuck.
sim() { perl -e 'alarm 180; exec @ARGV' xcrun simctl "$@" || echo "::notice title=self-test::simctl $1 $2 ended with $?"; }
ID=com.dannyboyy02-ux.voicenotes
mkdir -p "$2"
sim install booted "$1"
sim privacy booted grant microphone $ID
sim launch booted $ID
sleep 12
sim launch booted com.apple.Preferences
sleep 5
sim io booted screenshot "$2/recording.png"
sleep 32
sim launch booted $ID
sleep 12
LOG="$(xcrun simctl get_app_container booted $ID data)/Documents/selftest.log"
cat "$LOG"
echo "::notice title=self-test::$(grep -E "hidden|finished|page|failed" "$LOG" | cut -c1-260 | paste -sd '|' - | cut -c1-3800)"
xcrun simctl spawn booted log show --last 3m --style compact --predicate 'process == "VoiceNotes" AND (messageType == error OR messageType == fault)' 2>/dev/null | cut -c1-300 | tail -40
# The checks: it must have recorded out of sight, resumed there, and handed over sound of the right length.
python3 - "$LOG" <<'P'
import re, sys
text = open(sys.argv[1]).read()
hidden = [int(n) for n in re.findall(r"hidden recording recorded (\d+)", text)]
page = re.search(r"collected (\d+) of (\d+) bytes, (\S+), says (\d+) ms, plays (\d+) ms", text)
wrong = []
if len(hidden) < 15 or max(hidden) - min(hidden) < 15: wrong.append(f"recorded too little out of sight: {hidden}")
if not page: wrong.append("the page did not collect the recording")
elif page[1] != page[2] or abs(int(page[4]) - int(page[5])) > 500 or int(page[5]) < 30000: wrong.append("the page collected the wrong sound: " + page[0])
if "left on the phone: 0" not in text: wrong.append("the recording was left on the phone")
for w in wrong: print("::error title=self-test::" + w)
sys.exit(bool(wrong))
P
