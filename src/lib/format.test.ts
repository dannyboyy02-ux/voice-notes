import { expect, it } from "vitest";
import { dateTime, dayName, duration, runningClock, when } from "./format";

it("writes a running clock as iPhone does", () => {
  expect([0, 3_400, 65_000, 765_000, 3_729_000, -5].map(runningClock)).toEqual(["0:00", "0:03", "1:05", "12:45", "1:02:09", "0:00"]);
});

const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).toISOString();

it("names days by the calendar, as people say them", () => {
  const now = new Date(2026, 11, 23, 0, 30); // just past midnight
  expect([at(2026, 12, 23, 23), at(2026, 12, 22, 23, 50), at(2026, 12, 24, 0, 5), at(2026, 12, 21), at(2026, 12, 16), at(2025, 12, 23)].map((x) => dayName(x, now)))
    .toEqual(["Today", "Yesterday", "Tomorrow", "Monday", "Dec 16", "Dec 23, 2025"]);
  expect(when(at(2026, 12, 24, 10, 28), now).replace(/\s/g, " ")).toBe("Tomorrow, 10:28 AM");
  expect(dateTime(at(2026, 12, 21, 12, 28), now).replace(/\s/g, " ")).toBe("Dec 21, 12:28 PM");
});

it("writes lengths in minutes and hours", () => {
  expect([20, 1080, 3600, 4800, 3599].map(duration)).toEqual(["under a minute", "18 min", "1 hr", "1 hr 20 min", "1 hr"]);
});
