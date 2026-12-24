import type { Clips } from "@/lib/client/use-clips";
import type { Heard } from "@/lib/voice-types";
import { PlayIcon, StopIcon } from "./icons";

/** Plays a few seconds of a voice, or stops it. Still there, but off, once the audio is no longer kept. */
export default function ClipButton({ clips, voice, name }: { clips: Clips; voice: Heard | undefined; /** "Sam", "Speaker B in Call about the dock" */ name: string }) {
  const clip = voice?.clip;
  const on = !!voice && clips.playing === voice.id;
  return (
    <button type="button" className="icon-btn clip" disabled={!clip || clips.off} onClick={() => { if (clip) clips.toggle(voice.id, clip); }} aria-label={`${on ? "Stop" : "Play"} ${name}`} data-testid="clip">
      {on ? <StopIcon /> : <PlayIcon />}
    </button>
  );
}
