#!/bin/bash
# Runs the app in a simulator, sends it to the background for 40 seconds and reports what the microphone did.
# Usage: selftest.sh <VoiceNotes.app> <label>
set -u
# Each simulator command gets a minute at most, and says so when it is stuck.
sim() { perl -e 'alarm 60; exec @ARGV' xcrun simctl "$@" || echo "::notice title=$LABEL::simctl $1 $2 ended with $?"; }
LABEL="$2"
ID=com.dannyboyy02-ux.voicenotes
sim uninstall booted $ID
sim install booted "$1"
sim privacy booted grant microphone $ID
sim launch booted $ID
sleep 20
sim launch booted com.apple.Preferences
sleep 40
sim launch booted $ID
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
