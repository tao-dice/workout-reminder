import { describe, expect, it } from "vitest";
import { fullWeeksSince, getBlockWeek, getTodaysWorkout } from "./schedule.ts";

// All dates use the 01:00 UTC instant the cron fires at, to mirror production.
const at = (iso: string) => new Date(`${iso}T01:00:00Z`);

// 2026-06-01 is a Monday; used as the block anchor throughout.
const ANCHOR = at("2026-06-01");

describe("getTodaysWorkout", () => {
  it("returns each weekday's focus", () => {
    expect(getTodaysWorkout(at("2026-06-01"), ANCHOR)?.plan.focus).toBe("Upper push");
    expect(getTodaysWorkout(at("2026-06-02"), ANCHOR)?.plan.focus).toBe("Lower / glutes");
    expect(getTodaysWorkout(at("2026-06-03"), ANCHOR)?.plan.focus).toBe("Cardio + core");
    expect(getTodaysWorkout(at("2026-06-04"), ANCHOR)?.plan.focus).toBe("Upper pull");
    expect(getTodaysWorkout(at("2026-06-05"), ANCHOR)?.plan.focus).toBe("Glutes + cardio finisher");
  });

  it("returns null on weekends", () => {
    expect(getTodaysWorkout(at("2026-06-06"), ANCHOR)).toBeNull(); // Saturday
    expect(getTodaysWorkout(at("2026-06-07"), ANCHOR)).toBeNull(); // Sunday
  });

  it("includes exercises and the block-week label", () => {
    const wk = getTodaysWorkout(at("2026-06-01"), ANCHOR)!;
    expect(wk.plan.exercises.length).toBe(5);
    expect(wk.plan.exercises[0]).toMatchObject({ name: "Incline dumbbell press", sets: 3, reps: "10–12" });
    expect(wk.blockWeek.week).toBe(1);
  });
});

describe("fullWeeksSince", () => {
  it("counts whole weeks, flooring partial weeks", () => {
    expect(fullWeeksSince(ANCHOR, at("2026-06-01"))).toBe(0);
    expect(fullWeeksSince(ANCHOR, at("2026-06-07"))).toBe(0); // 6 days = still 0 full weeks
    expect(fullWeeksSince(ANCHOR, at("2026-06-08"))).toBe(1); // 7 days
    expect(fullWeeksSince(ANCHOR, at("2026-06-29"))).toBe(4); // 28 days
  });
});

describe("getBlockWeek", () => {
  it("maps weeks to the 1-4 cycle", () => {
    expect(getBlockWeek(at("2026-06-01"), ANCHOR).week).toBe(1); // week 0 → 1
    expect(getBlockWeek(at("2026-06-08"), ANCHOR).week).toBe(2); // +1
    expect(getBlockWeek(at("2026-06-15"), ANCHOR).week).toBe(3); // +2
    expect(getBlockWeek(at("2026-06-22"), ANCHOR).week).toBe(4); // +3
    expect(getBlockWeek(at("2026-06-29"), ANCHOR).week).toBe(1); // +4 → wraps
  });

  it("carries the right intensity guidance", () => {
    expect(getBlockWeek(at("2026-06-22"), ANCHOR)).toMatchObject({ style: "Deload", reps: "12–15" });
  });

  it("stays in range for dates before the anchor", () => {
    const wk = getBlockWeek(at("2026-05-25"), ANCHOR).week; // one week before
    expect(wk).toBeGreaterThanOrEqual(1);
    expect(wk).toBeLessThanOrEqual(4);
    expect(wk).toBe(4);
  });
});
