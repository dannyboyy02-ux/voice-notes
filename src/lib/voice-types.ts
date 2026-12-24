/**
 * What /api/voices takes and gives. "Heard" is one speaker of one conversation; an "ask" is one voice, heard in
 * one or more conversations, that the owner has not confirmed. Nobody is named until the owner says who it is.
 */
export type Heard = {
  id: string;
  recordingId: string;
  /** The speaker's letter in that conversation. */
  speaker: string;
  title: string | null;
  startedAt: string;
  /** A few seconds of them alone, while the audio is still kept. `from_ms` and `to_ms` are in the file behind `url`. */
  clip: { url: string; from_ms: number; to_ms: number } | null;
  /** Something they said. */
  quote: string | null;
};
export type Ask = {
  /** Who it sounds like, or null when it is nobody named yet. */
  name: string | null;
  voices: Heard[];
};
export type Person = { name: string; conversations: number };

export type VoicesRequest =
  /** Everyone still to be named and everyone named; with a recording, only who was recognized in it. */
  | { do: "who"; recordingId?: string }
  /** These voices are this person; the ones in `not` are not. Fills the name in on each conversation. */
  | { do: "name"; name: string; voices: string[]; not?: string[] }
  /** Not this person; without a name, never ask about these voices again. */
  | { do: "no"; voices: string[]; name: string | null }
  /** Everywhere the first name is used, the second is put. */
  | { do: "rename"; from: string; to: string }
  /** The voice is erased; names already on conversations stay. */
  | { do: "forget"; name: string };
/** The answer to "who". Every other request answers { ok: true }, and any failure { error }. */
export type Who = { asks: Ask[]; people: Person[] };
