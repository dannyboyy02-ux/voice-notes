"use client";

import { useRef, useState } from "react";
import { useRecorder } from "./RecorderProvider";

/**
 * Picks an audio file from the phone (Files, or an attachment saved from another app) and imports it.
 * The file is then uploaded, transcribed and summarised exactly like a recording made here.
 * With `folderId`, it is filed in that folder.
 */
export default function ImportButton({ folderId, onMessage, children }: { folderId?: string; onMessage: (text: string) => void; children: React.ReactNode }) {
  const { importFile } = useRecorder();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button className="icon-btn glass" disabled={busy} onClick={() => input.current?.click()} aria-label={busy ? "Importing audio" : "Import audio"} data-testid="import-button">{children}</button>
      <input
        ref={input}
        type="file"
        // Listed by extension as well as by type: iPhone greys out some audio files when only "audio/*" is given.
        accept="audio/*,video/mp4,.m4a,.mp3,.wav,.aac,.ogg,.oga,.opus,.webm,.flac,.mp4"
        multiple
        hidden
        data-testid="import-input"
        onChange={async (e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (!files.length) return;
          setBusy(true);
          const problems: string[] = [];
          for (const f of files) {
            const problem = await importFile(f, folderId);
            if (problem) problems.push(problem);
          }
          setBusy(false);
          onMessage(problems.length ? problems.join(" ") : files.length === 1 ? "Importing 1 file" : `Importing ${files.length} files`);
        }}
      />
    </>
  );
}
