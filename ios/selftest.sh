#!/bin/bash
# Runs the app in a simulator, sends it to the background for 40 seconds and reports what the microphone did.
# Usage: selftest.sh <VoiceNotes.app> <label>
set -u
ID=com.dannyboyy02-ux.voicenotes
xcrun simctl uninstall booted $ID 2>/dev/null
xcrun simctl install booted "$1"
xcrun simctl privacy booted grant microphone $ID
xcrun simctl launch booted $ID
sleep 20
xcrun simctl launch booted com.apple.Preferences
sleep 40
xcrun simctl launch booted $ID
sleep 5
LOG="$(xcrun simctl get_app_container booted $ID data)/Documents/selftest.log"
echo "===== $2"; cat "$LOG"
python3 - "$LOG" "$2" <<'P'
import json, sys
rows = [json.loads(l) for l in open(sys.argv[1]) if l.startswith("{")]
away = [r for r in rows if r.get("hidden")]
errors = [r["error"] for r in rows if "error" in r]
got = away[-1]["bytes"] - away[0]["bytes"] if len(away) > 1 else 0
print(f"::notice title={sys.argv[2]}::errors {errors}; reports while hidden {len(away)}; muted in {sum(r['muted'] for r in away)}; bytes recorded while hidden {got}; mute events {sum(r.get('event') == 'mute' for r in rows)}; {json.dumps(rows[0]) if rows else 'no report'}")
P
