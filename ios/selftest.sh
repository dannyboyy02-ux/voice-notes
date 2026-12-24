#!/bin/bash
# Checks what the app wrote down while LockScreenTest ran: it must have recorded with the phone locked, been paused,
# resumed and finished from the lock screen, and handed the page sound of the right length. And the reminder test's page
# must have switched reminders on, and been opened at To-Dos by the tap.
set -u
ID=com.dannyboyy02-ux.voicenotes
LOG="$(xcrun simctl get_app_container booted $ID data)/Documents/selftest.log"
cat "$LOG"
echo "::notice title=self-test::$(grep -E "hidden|page|failed" "$LOG" | sed -E 's/^[0-9:Z]+ //; s/ s hidden//; s/recorded //; s/level 0.00 bands active//' | cut -c1-200 | paste -sd '|' - | cut -c1-3800)"
REMINDERS="${LOG%selftest.log}reminders.log"
touch "$REMINDERS" # empty when the page never got as far as asking
cat "$REMINDERS"
echo "::notice title=reminders::$(paste -sd '|' - < "$REMINDERS")"
python3 - "$LOG" "$REMINDERS" <<'P'
import re, sys
text = open(sys.argv[1]).read()
rows = re.findall(r"hidden (\w+)(?: held)? recorded (\d+)", text)
phases = [p for i, (p, _) in enumerate(rows) if i == 0 or p != rows[i - 1][0]]
hidden = [int(n) for p, n in rows if p == "recording"]
page = re.search(r"collected (\d+) of (\d+) bytes, (\S+), says (\d+) ms, plays (\d+) ms", text)
wrong = []
if phases[:4] != ["recording", "paused", "recording", "paused"] or "idle" not in phases: wrong.append(f"the lock screen's buttons did not do their work: {phases}")
if len(hidden) < 12 or max(hidden) - min(hidden) < 12: wrong.append(f"recorded too little out of sight: {hidden}")
if not page: wrong.append("the page did not collect the recording")
elif page[1] != page[2] or abs(int(page[4]) - int(page[5])) > 500 or abs(int(page[5]) / 1000 - max(hidden)) > 3: wrong.append("the page collected the wrong sound: " + page[0])
if "left on the phone: 0" not in text: wrong.append("the recording was left on the phone")
reminders = open(sys.argv[2]).read()
if "switched on" not in reminders or "handed over" not in reminders: wrong.append("reminders could not be switched on: " + reminders)
if "at /todos, reminders on" not in reminders: wrong.append("tapping the reminder did not open To-Dos: " + reminders)
for w in wrong: print("::error title=self-test::" + w)
sys.exit(bool(wrong))
P
