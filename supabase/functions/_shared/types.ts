// Typed shapes for the tables that already exist in Supabase (created via the
// SQL Editor — see workout-update-v4.md). These are not parsed from the DB
// schema at runtime; they document the columns the functions read/write so the
// pure logic in planner.ts / onboarding.ts can be type-checked and unit-tested.
//
// IMPORTANT: the planner's safety filter keys off `neck_load <= max_neck_load`.
// Treat `max_neck_load` as the per-user ceiling and `exercise_library.neck_load`
// as the per-movement load; a user who flagged a neck limitation gets
// max_neck_load = 1, so any movement with neck_load >= 2 is excluded in code.

export type Limitations = {
  // Free-form area flags collected during onboarding, e.g. { neck: true, knee: true }.
  [area: string]: boolean | string[] | undefined;
  // Optional equipment the user cannot use (filters the exercise pool).
  exclude_equipment?: string[];
};

export type User = {
  telegram_user_id: number;
  chat_id: number | string;
  name: string | null;
  sex: string | null;
  age: number | null;
  height_cm: number | null;
  weight_kg: number | null;
  experience: string | null;
  goal: string | null;
  days_per_week: number | null;
  limitations: Limitations | null;
  max_neck_load: number | null;
  anchor_start: string | null; // YYYY-MM-DD
  onboarding_state: string | null;
  preferred_hour_utc: number | null;
  lang: string | null; // 'th' (default) | 'en' — drives every user-facing string

  // User-configurable daily reminder, stored as local wall-clock in `timezone`.
  reminder_hour: number | null;
  reminder_minute: number | null;
  timezone: string | null; // IANA tz, default 'Asia/Bangkok'
  last_reminded_on: string | null; // YYYY-MM-DD (local) of the last send; gates one/day
  is_active: boolean | null;
  consent_at: string | null;
  created_at?: string;
};

export type ExerciseLibraryRow = {
  id: number | string;
  name: string;
  pattern: string;
  primary_muscle: string | null;
  equipment: string | null;
  neck_load: number; // 1 = neck-safe, higher = more load on the neck
  difficulty: string | null;
  is_active: boolean;
};

// goal_templates.config jsonb shape. Fields are intentionally permissive — the
// rows are authored in the DB and we never want a slightly-different shape to
// crash the planner, so accessors are defensive.
export type GoalConfig = {
  rep_range?: [number, number] | string;
  rir?: number | string;
  rest_seconds?: number;
  volume?: unknown;
  cardio?: unknown;
  split_by_days?: { [days: string]: string }; // "3" | "4" | "5" -> split_templates.name
  progression?: ProgressionEntry[]; // length 4, indexed by block_week - 1
  planner_notes?: string;
};

export type ProgressionEntry = {
  rep_range?: [number, number] | string;
  reps?: [number, number] | string;
  rir?: number | string;
  style?: string;
  guidance?: string;
  [k: string]: unknown;
};

export type GoalTemplate = {
  goal: string;
  display_name: string;
  config: GoalConfig;
  updated_at?: string;
};

export type SplitSession = {
  focus: string;
  patterns: string[]; // ordered movement-pattern slots to fill
};

export type SplitTemplate = {
  name: string;
  sessions: SplitSession[];
};

// One exercise the planner chose for a slot.
export type PlannedExercise = {
  name: string;
  pattern: string;
  sets: number;
  reps: string;
  target?: string;
  note?: string;
};

// One day's plan as produced by the planner (LLM or deterministic fallback).
export type PlannerSession = {
  day_of_week: number; // 1 = Mon … 7 = Sun
  focus: string;
  exercises: PlannedExercise[];
};

export type PlannerOutput = {
  sessions: PlannerSession[];
};

// A row written to planned_sessions.
export type PlannedSessionRow = {
  user_id: number;
  week_start: string; // YYYY-MM-DD (Monday)
  day_of_week: number;
  block_week: number;
  focus: string;
  exercises: PlannedExercise[];
};

// A row read from workout_log when summarising recent training.
export type WorkoutLogRow = {
  id?: number | string;
  user_id: number;
  session_date: string;
  planned_id?: number | string | null;
  completed: boolean | null;
  intensity: string | null; // 'easy' | 'just_right' | 'hard'
  neck_status: string | null; // 'fine' | 'tight' | 'flare'
  exercise_feedback: Record<string, unknown> | null;
  created_at?: string;
};
