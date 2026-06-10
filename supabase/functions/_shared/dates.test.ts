import { describe, expect, it } from "vitest";
import { localWallClock } from "./dates.ts";

describe("localWallClock", () => {
  it("converts a UTC instant to Bangkok wall-clock (UTC+7)", () => {
    const r = localWallClock(new Date("2026-06-09T00:30:00Z"), "Asia/Bangkok");
    expect(r).toEqual({ date: "2026-06-09", hour: 7, minute: 30 });
  });

  it("rolls the local date forward across UTC midnight", () => {
    // 18:00 UTC is already the next calendar day in Bangkok (01:00).
    const r = localWallClock(new Date("2026-06-08T18:00:00Z"), "Asia/Bangkok");
    expect(r).toEqual({ date: "2026-06-09", hour: 1, minute: 0 });
  });

  it("rolls the local date backward for a negative offset (UTC-4 in June)", () => {
    const r = localWallClock(new Date("2026-06-09T02:00:00Z"), "America/New_York");
    expect(r).toEqual({ date: "2026-06-08", hour: 22, minute: 0 });
  });

  it("reports hour 0 at local midnight, not 24", () => {
    const r = localWallClock(new Date("2026-06-08T17:00:00Z"), "Asia/Bangkok");
    expect(r.hour).toBe(0);
    expect(r.date).toBe("2026-06-09");
  });
});
