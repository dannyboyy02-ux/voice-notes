import { expect, it } from "vitest";
import { bandText, silentWav } from "./lock-band";

it("makes a well-formed silent sound file", () => {
  const b = silentWav(2);
  const v = new DataView(b.buffer);
  expect(new TextDecoder().decode(b.slice(0, 4))).toBe("RIFF");
  expect(new TextDecoder().decode(b.slice(8, 16))).toBe("WAVEfmt ");
  expect(v.getUint32(4, true)).toBe(b.length - 8);
  expect(v.getUint32(40, true)).toBe(16_000);
  expect(b.slice(44).every((x) => x === 128)).toBe(true);
});

it("says Recording only while audio is being recorded", () => {
  expect(bandText({ paused: false, held: false }).title).toBe("Recording");
  expect(bandText({ paused: true, held: false }).title).toBe("Paused");
  expect(bandText({ paused: true, held: true }).title).toBe("Paused");
  expect(bandText({ paused: false, held: true })).toEqual({ title: "Microphone off", artist: "Open Voice Notes to carry on" });
});
