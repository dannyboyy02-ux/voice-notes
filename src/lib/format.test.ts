import { expect, it } from "vitest";
import { runningClock } from "./format";

it("writes a running clock as iPhone does", () => {
  expect([0, 3_400, 65_000, 765_000, 3_729_000, -5].map(runningClock)).toEqual(["0:00", "0:03", "1:05", "12:45", "1:02:09", "0:00"]);
});
