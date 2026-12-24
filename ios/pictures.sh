#!/bin/bash
# Prints the pictures in a folder into the log, small, so they can be looked at without downloading anything.
cd "$1" 2>/dev/null || exit 0
for p in *.png; do
  [ -e "$p" ] || continue
  sips -Z "${2:-500}" -s format jpeg -s formatOptions 60 "$p" --out /tmp/small.jpg > /dev/null
  echo "PICTURE ${p%.png}"; base64 -i /tmp/small.jpg | fold -w 4000; echo "END PICTURE"
done
