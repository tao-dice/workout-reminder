import { describe, expect, it } from "vitest";
import {
  blockWeekFor,
  fromISODate,
  isoDayOfWeek,
  mondayOf,
  nextWeekStart,
  toISODate,
} from "./dates.ts";
import {
  buildExercisePool,
  currentWeekContextFor,
  deterministicPlan,
  formatPlannedSession,
  repBounds,
  splitNameForUser,
  summariseLogs,
  validatePlan,
  weekContextFor,
} from "./planner.ts";
import type {
  ExerciseLibraryRow,
  GoalConfig,
  PlannerOutput,
  SplitTemplate,
  User,
  WorkoutLogRow,
} from "./types.ts";

const baseUser: User = {
  telegram_user_id: 1,
  chat_id: 1,
  name: "Test",
  sex: "female",
  age: 30,
  height_cm: 168,
  weight_kg: 62,
  experience: "intermediate",
  goal: "recomp",
  days_per_week: 2,
  limitations: null,
  max_neck_load: null,
  anchor_start: "2026-06-01", // Monday
  onboarding_state: "done",
  preferred_hour_utc: 1,
  lang: "en",
  reminder_hour: 8,
  reminder_minute: 0,
  timezone: "Asia/Bangkok",
  last_reminded_on: null,
  is_active: true,
  consent_at: "2026-06-01T00:00:00Z",
};

const library: ExerciseLibraryRow[] = [
  { id: 1, name: "Hip thrust", pattern: "hip_extension", primary_muscle: "glutes", equipment: "barbell", neck_load: 1, difficulty: "med", is_active: true },
  { id: 2, name: "Overhead press", pattern: "vertical_push", primary_muscle: "shoulders", equipment: "barbell", neck_load: 3, difficulty: "hard", is_active: true },
  { id: 3, name: "Lat pulldown", pattern: "vertical_pull", primary_muscle: "back", equipment: "cable", neck_load: 1, difficulty: "easy", is_active: true },
  { id: 4, name: "Retired move", pattern: "hip_extension", primary_muscle: "glutes", equipment: "machine", neck_load: 1, difficulty: "easy", is_active: false },
];

describe("date math", () => {
  it("finds the Monday of the current week", () => {
    expect(toISODate(mondayOf(fromISODate("2026-06-07")))).toBe("2026-06-01"); // Sun -> prior Mon
    expect(toISODate(mondayOf(fromISODate("2026-06-08")))).toBe("2026-06-08"); // Mon -> itself
  });

  it("computes the next week's Monday", () => {
    expect(toISODate(nextWeekStart(fromISODate("2026-06-07")))).toBe("2026-06-08"); // Sunday eve run
    expect(toISODate(nextWeekStart(fromISODate("2026-06-08")))).toBe("2026-06-15");
  });

  it("uses ISO weekdays (Mon=1, Sun=7)", () => {
    expect(isoDayOfWeek(fromISODate("2026-06-08"))).toBe(1);
    expect(isoDayOfWeek(fromISODate("2026-06-07"))).toBe(7);
  });

  it("cycles block weeks 1-4 from the anchor", () => {
    const anchor = fromISODate("2026-06-01");
    expect(blockWeekFor(anchor, fromISODate("2026-06-01"))).toBe(1);
    expect(blockWeekFor(anchor, fromISODate("2026-06-08"))).toBe(2);
    expect(blockWeekFor(anchor, fromISODate("2026-06-22"))).toBe(4);
    expect(blockWeekFor(anchor, fromISODate("2026-06-29"))).toBe(1); // wraps
  });
});

describe("weekContextFor", () => {
  it("plans next week with the right block", () => {
    const ctx = weekContextFor(baseUser, fromISODate("2026-06-07")); // Sunday
    expect(ctx.weekStart).toBe("2026-06-08");
    expect(ctx.blockWeek).toBe(2);
  });
});

describe("currentWeekContextFor", () => {
  it("plans the current week (Monday of the user's local week)", () => {
    const ctx = currentWeekContextFor(baseUser, fromISODate("2026-06-10")); // Wed
    expect(ctx.weekStart).toBe("2026-06-08"); // Monday of the same week, not next
    expect(ctx.blockWeek).toBe(2);
  });

  it("uses the user's timezone to decide the local week", () => {
    // 2026-06-08 00:30 UTC is still Sunday 2026-06-07 in a UTC-7 zone, so the
    // current week's Monday is the prior one — not the UTC week's Monday.
    const user: User = { ...baseUser, timezone: "America/Los_Angeles" };
    const ctx = currentWeekContextFor(user, new Date("2026-06-08T00:30:00Z"));
    expect(ctx.weekStart).toBe("2026-06-01");
  });
});

describe("buildExercisePool (safety filter)", () => {
  it("excludes inactive moves and moves above the neck ceiling", () => {
    const neckUser: User = { ...baseUser, max_neck_load: 1 };
    const pool = buildExercisePool(library, neckUser);
    const names = pool.map((e) => e.name);
    expect(names).toContain("Hip thrust");
    expect(names).toContain("Lat pulldown");
    expect(names).not.toContain("Overhead press"); // neck_load 3 > 1
    expect(names).not.toContain("Retired move"); // inactive
  });

  it("never returns a neck_load >= 2 move for a neck-flagged user", () => {
    const neckUser: User = { ...baseUser, max_neck_load: 1 };
    const pool = buildExercisePool(library, neckUser);
    expect(pool.every((e) => e.neck_load <= 1)).toBe(true);
  });

  it("excludes equipment listed in limitations", () => {
    const user: User = { ...baseUser, max_neck_load: 5, limitations: { exclude_equipment: ["cable"] } };
    const pool = buildExercisePool(library, user);
    expect(pool.map((e) => e.name)).not.toContain("Lat pulldown");
  });

  it("includes everything for an unrestricted user", () => {
    const pool = buildExercisePool(library, { ...baseUser, max_neck_load: null });
    expect(pool.map((e) => e.name).sort()).toEqual(["Hip thrust", "Lat pulldown", "Overhead press"]);
  });
});

const split: SplitTemplate = {
  name: "2day",
  sessions: [
    { focus: "Lower", patterns: ["hip_extension", "vertical_pull"] },
    { focus: "Upper", patterns: ["vertical_pull", "hip_extension"] },
  ],
};
const config: GoalConfig = { rep_range: [10, 15], split_by_days: { "2": "2day" } };

describe("splitNameForUser", () => {
  it("maps days_per_week to a split name", () => {
    expect(splitNameForUser(config, 2)).toBe("2day");
    expect(splitNameForUser(config, 4)).toBeNull();
  });
});

describe("repBounds", () => {
  it("prefers the block-week progression range over the base range", () => {
    const c: GoalConfig = { rep_range: [12, 15], progression: [{}, {}, { reps: "8-10" }, {}] };
    expect(repBounds(c, 3)).toEqual({ min: 8, max: 10 });
    expect(repBounds(c, 1)).toEqual({ min: 12, max: 15 });
  });
});

describe("validatePlan", () => {
  const pool = buildExercisePool(library, { ...baseUser, max_neck_load: 1 });

  const goodPlan: PlannerOutput = {
    sessions: [
      { day_of_week: 1, focus: "Lower", exercises: [
        { name: "Hip thrust", pattern: "hip_extension", sets: 3, reps: "12" },
        { name: "Lat pulldown", pattern: "vertical_pull", sets: 3, reps: "12" },
      ] },
      { day_of_week: 3, focus: "Upper", exercises: [
        { name: "Lat pulldown", pattern: "vertical_pull", sets: 3, reps: "12" },
        { name: "Hip thrust", pattern: "hip_extension", sets: 3, reps: "12" },
      ] },
    ],
  };

  it("accepts a well-formed plan", () => {
    const r = validatePlan(goodPlan, { pool, split, config, blockWeek: 1 });
    expect(r.valid).toBe(true);
    expect(r.errors).toEqual([]);
  });

  it("rejects an exercise not in the pool", () => {
    const bad: PlannerOutput = JSON.parse(JSON.stringify(goodPlan));
    bad.sessions[0].exercises[0].name = "Overhead press"; // filtered out by neck ceiling
    const r = validatePlan(bad, { pool, split, config, blockWeek: 1 });
    expect(r.valid).toBe(false);
    expect(r.errors.join(" ")).toContain("not in pool");
  });

  it("rejects duplicate training days", () => {
    const bad: PlannerOutput = JSON.parse(JSON.stringify(goodPlan));
    bad.sessions[1].day_of_week = 1;
    const r = validatePlan(bad, { pool, split, config, blockWeek: 1 });
    expect(r.valid).toBe(false);
    expect(r.errors.join(" ")).toContain("duplicate day_of_week");
  });

  it("rejects a wrong slot count", () => {
    const bad: PlannerOutput = JSON.parse(JSON.stringify(goodPlan));
    bad.sessions[0].exercises.pop();
    const r = validatePlan(bad, { pool, split, config, blockWeek: 1 });
    expect(r.valid).toBe(false);
    expect(r.errors.join(" ")).toContain("slots");
  });

  it("rejects reps far outside the goal+block band", () => {
    const bad: PlannerOutput = JSON.parse(JSON.stringify(goodPlan));
    bad.sessions[0].exercises[0].reps = "30"; // way above 10-15
    const r = validatePlan(bad, { pool, split, config, blockWeek: 1 });
    expect(r.valid).toBe(false);
    expect(r.errors.join(" ")).toContain("out of band");
  });
});

describe("deterministicPlan fallback", () => {
  it("produces a plan that passes validation and stays in the pool", () => {
    const pool = buildExercisePool(library, { ...baseUser, max_neck_load: 1 });
    const plan = deterministicPlan({ split, pool, config, blockWeek: 1 });
    const r = validatePlan(plan, { pool, split, config, blockWeek: 1 });
    expect(r.valid).toBe(true);
    const poolNames = new Set(pool.map((e) => e.name));
    for (const s of plan.sessions) {
      for (const ex of s.exercises) expect(poolNames.has(ex.name)).toBe(true);
    }
  });
});

describe("summariseLogs", () => {
  it("summarises completion, last status, and neck flags", () => {
    const logs: WorkoutLogRow[] = [
      { user_id: 1, session_date: "2026-06-05", completed: true, intensity: "hard", neck_status: "tight", exercise_feedback: { "Hip thrust": { weight: 60 } } },
      { user_id: 1, session_date: "2026-06-03", completed: true, intensity: "just_right", neck_status: "fine", exercise_feedback: { "Hip thrust": { weight: 55 } } },
      { user_id: 1, session_date: "2026-06-01", completed: false, intensity: null, neck_status: null, exercise_feedback: null },
    ];
    const s = summariseLogs(logs);
    expect(s.sessions).toBe(3);
    expect(s.completed).toBe(2);
    expect(s.lastIntensity).toBe("hard"); // most recent
    expect(s.recentNeckFlags).toBe(1);
    expect(s.topWeights["Hip thrust"]).toBe(60);
  });
});

describe("formatPlannedSession", () => {
  it("renders focus, block week, and exercises", () => {
    const text = formatPlannedSession("Lower", 2, [
      { name: "Hip thrust", pattern: "hip_extension", sets: 3, reps: "12", target: "12 reps, 2 RIR" },
    ]);
    expect(text).toContain("Lower");
    expect(text).toContain("Week 2");
    expect(text).toContain("Hip thrust — 3 × 12 — 12 reps, 2 RIR");
  });
});
