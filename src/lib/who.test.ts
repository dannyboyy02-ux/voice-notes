import { describe, expect, it } from "vitest";
import { decline, fromWords, questionOf, readGuesses, shorten } from "./who";

const line = (speaker: string, start_ms: number, text: string) => ({ speaker, start_ms, text });
const guess = (name: string) => ({ name, at_ms: 1000, quote: "…" });

describe("names said in a conversation", () => {
  const lines = [line("A", 0, "Morning. This is Sam from accounting."), line("B", 4000, "Hi, good to meet you."), line("A", 8000, "Thanks, Sam. Ask Dana about it."), line("C", 9000, "I'm Lee O'Neil.")];
  it("keeps a name that is in the transcript, with the line it was said in", () => {
    expect(fromWords([{ speaker: "B", name: "Sam", at_ms: 8000 }, { speaker: "Speaker C", name: "Lee O'Neil", at_ms: null }], lines, {})).toEqual({
      B: { name: "Sam", at_ms: 8000, quote: "Thanks, Sam. Ask Dana about it." }, C: { name: "Lee O'Neil", at_ms: 9000, quote: "I'm Lee O'Neil." },
    });
  });
  it("drops a name nobody said, a speaker who is not there, and one who already has a name", () => {
    expect(fromWords([{ speaker: "B", name: "Pat", at_ms: 0 }, { speaker: "D", name: "Sam", at_ms: 0 }, { speaker: "A", name: "Dan", at_ms: 0 }], lines, {})).toEqual({}); // "Dan" is not "Dana"
    expect(fromWords([{ speaker: "B", name: "Sam", at_ms: 0 }], lines, { B: "Samir" })).toEqual({});
  });
  it("asks about nobody when a name is claimed for two speakers or is taken", () => {
    expect(fromWords([{ speaker: "B", name: "Sam", at_ms: 0 }, { speaker: "C", name: "sam", at_ms: 0 }], lines, {})).toEqual({});
    expect(fromWords([{ speaker: "B", name: "Sam", at_ms: 0 }], lines, { A: "Sam" })).toEqual({});
  });
  it("shows the words around a name in a long line", () => {
    const long = `${"word ".repeat(60)}thanks, Sam, ${"more ".repeat(60)}`;
    const { quote } = fromWords([{ speaker: "B", name: "Sam", at_ms: 0 }], [line("B", 0, "Hi"), line("A", 1, long)], {}).B;
    expect(quote).toMatch(/^….*thanks, Sam,.*…$/);
    expect(quote.length).toBeLessThan(125);
    expect(shorten("short")).toBe("short");
  });
});

describe("what to ask", () => {
  const rec = { heard_names: { B: guess("Sam") }, said_names: { A: guess("Dan"), B: guess("Samuel") } };
  it("asks one thing at a time, voices first, and nothing once answered", () => {
    expect(questionOf(["A", "B"], rec)).toMatchObject({ speaker: "B", name: "Sam" });
    expect(questionOf(["A", "B"], { ...rec, speaker_names: { B: "Sam" } })).toMatchObject({ speaker: "A", name: "Dan" });
    expect(questionOf(["A", "B"], { ...rec, speaker_names: { A: "Dan", B: "Sam" } })).toBeNull();
    expect(questionOf(["A", "B"], {})).toBeNull();
  });
  it("does not ask again after a no, but may ask about another name", () => {
    const declined_names = decline(decline(null, "A", "Dan"), "B", "Sam");
    expect(declined_names).toEqual({ A: ["dan"], B: ["sam"] });
    expect(questionOf(["A", "B"], { ...rec, declined_names })).toMatchObject({ speaker: "B", name: "Samuel" });
    expect(questionOf(["A", "B"], { ...rec, declined_names: decline(declined_names, "B", "Samuel") })).toBeNull();
  });
  it("ignores anything malformed", () => {
    expect(readGuesses({ B: { name: 5 }, C: null, "<b>": guess("x"), D: { name: "Sam" } })).toEqual({});
    expect(questionOf(["B"], { heard_names: "x", said_names: [], declined_names: 3 })).toBeNull();
  });
});
