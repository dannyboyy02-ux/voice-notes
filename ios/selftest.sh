#!/bin/bash
# Runs the app in a simulator, sends it to the background for 40 seconds and reports what the microphone did.
# Usage: selftest.sh <VoiceNotes.app> <label>
set -u
# Each simulator command gets three minutes at most, and says so when it is stuck.
sim() { perl -e 'alarm 180; exec @ARGV' xcrun simctl "$@" || echo "::notice title=$LABEL::simctl $1 $2 ended with $?"; }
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
# What WebKit and the system said about capture, which names the reason when a recording ends.
xcrun simctl spawn booted log show --last 2m --style compact --predicate '(subsystem == "com.apple.WebKit" AND (eventMessage CONTAINS[c] "captur" OR eventMessage CONTAINS[c] "status bar" OR eventMessage CONTAINS[c] "StatusBar" OR eventMessage CONTAINS[c] "interrupt")) OR eventMessage CONTAINS "StyleOverride"' 2>/dev/null > /tmp/webkit.log
echo "----- system log, $(wc -l < /tmp/webkit.log) lines"; grep -iE "fail|error|status ?bar|StyleOverride|interrupt" /tmp/webkit.log | cut -c1-400 | tail -60
WHY="$(grep -iE "captureFailed|status bar failed|StatusBarOverride failed|no audio received|not high enough|media stream capture" /tmp/webkit.log | sed 's/^.*\] //' | cut -c1-220 | sort -u | head -6 | paste -sd '|' -)"
echo "::notice title=$LABEL, system log::${WHY:-nothing about a failure}"
grep -v '^{' "$LOG"
python3 - "$LOG" "$2" <<'P'
import json, sys
rows = [json.loads(l) for l in open(sys.argv[1]) if l.startswith("{")]
away = [r for r in rows if r.get("hidden")]
errors = [r["error"] for r in rows if "error" in r]
got = away[-1]["bytes"] - away[0]["bytes"] if len(away) > 1 else 0
print(f"::notice title={sys.argv[2]}::errors {errors}; reports while hidden {len(away)}; muted in {sum(r['muted'] for r in away)}; bytes recorded while hidden {got}; events {[(r['at'], r['event']) for r in rows if 'event' in r]}; {json.dumps(rows[0]) if rows else 'no report'}")
P
