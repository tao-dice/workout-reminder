// Typed transcription of ../../../workout-program.md — the single source of
// truth for the bot's message content. Do NOT parse the markdown at runtime;
// edit this file when the program changes.

export type Exercise = {
  name: string;
  sets: number;
  reps: string;
  note?: string;
};

export type DayPlan = {
  focus: string;
  exercises: Exercise[];
  note?: string;
};

export type BlockWeek = {
  week: number;
  style: string;
  reps: string;
  guidance: string;
};

// Weekday index (JS getUTCDay(): 0 = Sun … 6 = Sat) → plan.
// Sat (6) and Sun (0) are intentionally absent — rest days, no message.
export const WEEKLY_SPLIT: Record<number, DayPlan> = {
  // Monday — Upper push
  1: {
    focus: "Upper push",
    exercises: [
      { name: "Incline dumbbell press", sets: 3, reps: "10–12" },
      { name: "Seated chest press machine", sets: 3, reps: "12" },
      { name: "Lateral raise (light)", sets: 3, reps: "15" },
      { name: "Cable triceps pushdown", sets: 3, reps: "15" },
      { name: "Push-ups (knees or full)", sets: 2, reps: "near failure" },
    ],
    note: "Skip heavy overhead pressing — it loads the neck. Keep lateral raises light.",
  },
  // Tuesday — Lower / glutes
  2: {
    focus: "Lower / glutes",
    exercises: [
      { name: "Hip thrust", sets: 3, reps: "12–15" },
      { name: "Romanian deadlift", sets: 3, reps: "12" },
      { name: "Cable glute kickback", sets: 3, reps: "15 each" },
      { name: "Goblet squat", sets: 3, reps: "15" },
      { name: "Walking lunge (bodyweight)", sets: 2, reps: "12 each" },
    ],
    note: "Moderate weight, higher reps — shape glutes without bulking quads.",
  },
  // Wednesday — Cardio + core
  3: {
    focus: "Cardio + core",
    exercises: [
      { name: "Low-impact cardio", sets: 1, reps: "30–40 min" },
      { name: "Plank", sets: 3, reps: "30–45 s" },
      { name: "Dead bug", sets: 3, reps: "10" },
      { name: "Bird dog", sets: 3, reps: "10 each" },
      { name: "Side plank", sets: 2, reps: "20 s each" },
    ],
    note: "No sit-ups or crunches — they flare the neck. Braced core only.",
  },
  // Thursday — Upper pull
  4: {
    focus: "Upper pull",
    exercises: [
      { name: "Lat pulldown", sets: 3, reps: "12" },
      { name: "Seated cable row", sets: 3, reps: "12" },
      { name: "Face pull", sets: 3, reps: "15" },
      { name: "Dumbbell biceps curl", sets: 3, reps: "12" },
      { name: "Band pull-apart", sets: 2, reps: "20" },
    ],
    note: "Face pulls & band pull-aparts fix forward-head posture — your headache defense.",
  },
  // Friday — Glutes + cardio finisher
  5: {
    focus: "Glutes + cardio finisher",
    exercises: [
      { name: "Hip thrust or glute bridge", sets: 3, reps: "15" },
      { name: "Banded lateral walk / cable abduction", sets: 3, reps: "20" },
      { name: "Step-up (moderate)", sets: 3, reps: "12 each" },
      { name: "Bulgarian split squat (light)", sets: 2, reps: "10 each" },
      { name: "Steady cardio finisher", sets: 1, reps: "20 min" },
    ],
  },
};

// 4-week block progression. Cycles week 1 → 4 → 1 … from the anchor date.
export const BLOCK_PROGRESSION: Record<number, BlockWeek> = {
  1: { week: 1, style: "Volume", reps: "12–15", guidance: "Moderate weight, leave 2–3 reps in reserve." },
  2: { week: 2, style: "Volume+", reps: "10–12", guidance: "Add a set or a little weight." },
  3: { week: 3, style: "Intensity", reps: "8–10", guidance: "Heavier — push the last set near failure." },
  4: { week: 4, style: "Deload", reps: "12–15", guidance: "Light (~60%) — recover and let the neck settle." },
};
