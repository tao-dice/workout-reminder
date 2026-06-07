import { describe, expect, it } from "vitest";
import { formatMessage } from "./format.ts";
import { getTodaysWorkout } from "./schedule.ts";

const at = (iso: string) => new Date(`${iso}T01:00:00Z`);
const ANCHOR = at("2026-06-01");

describe("formatMessage", () => {
  const wk = getTodaysWorkout(at("2026-06-01"), ANCHOR)!;
  const msg = formatMessage(wk.plan, wk.blockWeek);

  it("leads with the focus and block-week guidance", () => {
    const lines = msg.split("\n");
    expect(lines[0]).toContain("Upper push");
    expect(lines[1]).toContain("Week 1");
    expect(lines[1]).toContain("Volume");
    expect(msg).toContain("leave 2–3 reps in reserve");
  });

  it("lists every exercise with its scheme", () => {
    expect(msg).toContain("• Incline dumbbell press — 3 × 10–12");
    expect(msg).toContain("• Push-ups (knees or full) — 2 × near failure");
  });

  it("renders one-off entries without a set multiplier", () => {
    const wed = getTodaysWorkout(at("2026-06-03"), ANCHOR)!;
    expect(formatMessage(wed.plan, wed.blockWeek)).toContain("• Low-impact cardio — 30–40 min");
  });

  it("stays comfortably under 25 lines", () => {
    expect(msg.split("\n").length).toBeLessThanOrEqual(25);
  });
});
