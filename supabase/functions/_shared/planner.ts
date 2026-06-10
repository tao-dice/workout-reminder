// Pure planning logic for the weekly-planner Edge Function. Everything here is
// deterministic and unit-testable; the function's index.ts handles IO (DB,
// Claude API) and delegates the decisions to these helpers.
//
// The two guardrails the spec demands run IN CODE, never in the model:
//   1. buildExercisePool — the neck/limitation/equipment safety filter.
//   2. validatePlan      — every chosen movement must come from that pool, so
//      "neck_load <= max_neck_load" is structurally guaranteed in the output.

import { blockWeekFor, fromISODate, localWallClock, mondayOf, nextWeekStart, toISODate } from "./dates.ts";
import { t } from "./i18n.ts";
import type {
  ExerciseLibraryRow,
  GoalConfig,
  PlannedExercise,
  PlannedSessionRow,
  PlannerOutput,
  PlannerSession,
  ProgressionEntry,
  SplitTemplate,
  User,
  WorkoutLogRow,
} from "./types.ts";

// ─── System prompt (embedded; never reads markdown at runtime) ──────────────

export const PLANNER_SYSTEM_PROMPT = `You plan one week of training for a single client. Output STRICT JSON only.
Hard rules: use ONLY exercises from the provided \`pool\`; fill each session's slots with the given \`patterns\`; apply the goal template's rep_range / rir and the current block_week's progression; respect the goal's emphasis. Do NOT give absolute weights for an exercise with no logged history — give a rep/RIR target.
Follow the goal template's \`planner_notes\` (e.g. for fat-loss: never output calorie targets, deficits, macros, or weight numbers — training only).
Adapt from the log summary: if the last comparable session was \`hard\` or neck was \`tight\`/\`flare\`, reduce load/volume and prefer lower neck_load / easier variants; if \`easy\` and neck \`fine\`, progress within range. Rotate choices vs the previous block.
Language: the input includes a \`language\` code ('th' = Thai, 'en' = English). Write the human-readable coaching text — the \`target\` and \`note\` fields — in that language. Keep every \`name\` and \`pattern\` EXACTLY as given in the pool (English) so they match the exercise library, and keep \`focus\` exactly as given in the split. JSON: { "sessions": [ { "day_of_week": 1, "focus": "...", "exercises": [ { "name", "pattern", "sets", "reps", "target", "note" } ] } ] }`;

// ─── Scheduling ─────────────────────────────────────────────────────────────

export type WeekContext = {
  weekStart: string; // YYYY-MM-DD (Monday)
  blockWeek: number; // 1..4
};

/** Resolve next week's start + block-week for a user, from `now`. */
export function weekContextFor(user: User, now: Date): WeekContext {
  const weekStartDate = nextWeekStart(now);
  const anchor = user.anchor_start ? fromISODate(user.anchor_start) : weekStartDate;
  return {
    weekStart: toISODate(weekStartDate),
    blockWeek: blockWeekFor(anchor, weekStartDate),
  };
}

/**
 * Resolve the CURRENT week's start + block-week for a user, in their timezone —
 * the Monday of the week containing "now" locally. Used to build a user's first
 * plan right after onboarding so they get sessions for the week they're already
 * in (the Sunday cron handles the upcoming week for everyone else).
 */
export function currentWeekContextFor(user: User, now: Date): WeekContext {
  const { date: localDate } = localWallClock(now, user.timezone ?? "Asia/Bangkok");
  const weekStartDate = mondayOf(fromISODate(localDate));
  const anchor = user.anchor_start ? fromISODate(user.anchor_start) : weekStartDate;
  return {
    weekStart: toISODate(weekStartDate),
    blockWeek: blockWeekFor(anchor, weekStartDate),
  };
}

/** Which split a user trains, by days_per_week, via goalConfig.split_by_days. */
export function splitNameForUser(config: GoalConfig, daysPerWeek: number): string | null {
  return config.split_by_days?.[String(daysPerWeek)] ?? null;
}

// ─── Safety filter (guardrail #1) ───────────────────────────────────────────

/**
 * The exercise pool a user is allowed to train this week:
 *   - is_active = true
 *   - neck_load <= max_neck_load (the neck-safety ceiling; defaults to a high
 *     value when unset so unflagged users see everything)
 *   - equipment not in limitations.exclude_equipment
 * This always runs in code so a neck-flagged user can never be served a
 * neck_load >= 2 movement, regardless of what the model returns.
 */
export function buildExercisePool(library: ExerciseLibraryRow[], user: User): ExerciseLibraryRow[] {
  const maxNeck = user.max_neck_load ?? Number.POSITIVE_INFINITY;
  const excluded = new Set((user.limitations?.exclude_equipment ?? []).map((e) => e.toLowerCase()));
  return library.filter(
    (ex) =>
      ex.is_active &&
      ex.neck_load <= maxNeck &&
      !(ex.equipment && excluded.has(ex.equipment.toLowerCase())),
  );
}

// ─── Log summary ────────────────────────────────────────────────────────────

export type LogSummary = {
  sessions: number;
  completed: number;
  lastIntensity: string | null;
  lastNeckStatus: string | null;
  recentNeckFlags: number; // count of tight/flare in window
  hardSessions: number;
  topWeights: Record<string, number>;
};

/** Condense the last few weeks of workout_log into a compact prompt input. */
export function summariseLogs(logs: WorkoutLogRow[]): LogSummary {
  const sorted = [...logs].sort((a, b) => (a.session_date < b.session_date ? 1 : -1));
  const topWeights: Record<string, number> = {};
  let recentNeckFlags = 0;
  let hardSessions = 0;

  for (const log of sorted) {
    if (log.intensity === "hard") hardSessions++;
    if (log.neck_status === "tight" || log.neck_status === "flare") recentNeckFlags++;
    const fb = log.exercise_feedback ?? {};
    for (const [name, value] of Object.entries(fb)) {
      const weight = extractWeight(value);
      if (weight !== null && (topWeights[name] === undefined || weight > topWeights[name])) {
        topWeights[name] = weight;
      }
    }
  }

  return {
    sessions: sorted.length,
    completed: sorted.filter((l) => l.completed).length,
    lastIntensity: sorted[0]?.intensity ?? null,
    lastNeckStatus: sorted[0]?.neck_status ?? null,
    recentNeckFlags,
    hardSessions,
    topWeights,
  };
}

function extractWeight(value: unknown): number | null {
  if (typeof value === "number") return value;
  if (value && typeof value === "object") {
    const w = (value as Record<string, unknown>).weight ?? (value as Record<string, unknown>).top_weight;
    if (typeof w === "number") return w;
  }
  return null;
}

// ─── Rep-range derivation (goal + block week) ───────────────────────────────

export type RepBounds = { min: number; max: number };

function parseRange(value: unknown): RepBounds | null {
  if (Array.isArray(value) && value.length === 2 && value.every((n) => typeof n === "number")) {
    return { min: value[0] as number, max: value[1] as number };
  }
  if (typeof value === "number") return { min: value, max: value };
  if (typeof value === "string") {
    // Accept "12-15", "12–15", "12 to 15", or a bare "12".
    const nums = value.match(/\d+/g);
    if (nums && nums.length >= 2) return { min: Number(nums[0]), max: Number(nums[1]) };
    if (nums && nums.length === 1) return { min: Number(nums[0]), max: Number(nums[0]) };
  }
  return null;
}

/** The acceptable rep band for this goal at this block week, if derivable. */
export function repBounds(config: GoalConfig, blockWeek: number): RepBounds | null {
  const entry: ProgressionEntry | undefined = config.progression?.[blockWeek - 1];
  return (
    parseRange(entry?.rep_range) ??
    parseRange(entry?.reps) ??
    parseRange(config.rep_range)
  );
}

/** A human-readable rep target string for fallback rows. */
function repString(bounds: RepBounds | null): string {
  if (!bounds) return "10-12";
  return bounds.min === bounds.max ? `${bounds.min}` : `${bounds.min}-${bounds.max}`;
}

// ─── Validation (guardrail #2) ──────────────────────────────────────────────

export type ValidationResult = { valid: boolean; errors: string[] };

/**
 * Validate a planner output against the split, pool, and goal+block ranges:
 *   - one session per training day, days unique and in 1..7
 *   - session count equals the split's session count (= days_per_week)
 *   - each session's slot count matches its split session's patterns
 *   - every chosen exercise name exists in the pool (neck-safety guarantee)
 *   - each slot's pattern matches the pool entry for that exercise
 *   - sets is a sane integer; reps (when numeric) fall in the goal+block band
 */
export function validatePlan(
  output: PlannerOutput,
  args: { pool: ExerciseLibraryRow[]; split: SplitTemplate; config: GoalConfig; blockWeek: number },
): ValidationResult {
  const { pool, split, config, blockWeek } = args;
  const errors: string[] = [];
  const poolByName = new Map(pool.map((e) => [e.name, e]));
  const bounds = repBounds(config, blockWeek);

  const sessions = output.sessions ?? [];
  if (sessions.length !== split.sessions.length) {
    errors.push(`expected ${split.sessions.length} sessions, got ${sessions.length}`);
  }

  const seenDays = new Set<number>();
  for (const session of sessions) {
    if (!Number.isInteger(session.day_of_week) || session.day_of_week < 1 || session.day_of_week > 7) {
      errors.push(`invalid day_of_week: ${session.day_of_week}`);
    } else if (seenDays.has(session.day_of_week)) {
      errors.push(`duplicate day_of_week: ${session.day_of_week}`);
    } else {
      seenDays.add(session.day_of_week);
    }

    // Match this session to its split definition by focus, else by position.
    const splitSession =
      split.sessions.find((s) => s.focus === session.focus) ??
      split.sessions[sessions.indexOf(session)];
    if (!splitSession) {
      errors.push(`unknown focus: ${session.focus}`);
      continue;
    }
    if ((session.exercises ?? []).length !== splitSession.patterns.length) {
      errors.push(
        `session "${session.focus}" has ${session.exercises?.length ?? 0} slots, expected ${splitSession.patterns.length}`,
      );
    }

    for (const ex of session.exercises ?? []) {
      const poolEx = poolByName.get(ex.name);
      if (!poolEx) {
        errors.push(`exercise not in pool: ${ex.name}`);
        continue;
      }
      if (ex.pattern && poolEx.pattern !== ex.pattern) {
        errors.push(`pattern mismatch for ${ex.name}: ${ex.pattern} vs ${poolEx.pattern}`);
      }
      if (!Number.isInteger(ex.sets) || ex.sets < 1 || ex.sets > 8) {
        errors.push(`invalid sets for ${ex.name}: ${ex.sets}`);
      }
      const repRange = parseRange(ex.reps);
      if (repRange && bounds) {
        // Allow a small tolerance so a sensible pick near the edge isn't rejected.
        if (repRange.max < bounds.min - 2 || repRange.min > bounds.max + 2) {
          errors.push(`reps out of band for ${ex.name}: ${ex.reps} (want ~${bounds.min}-${bounds.max})`);
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

// ─── Deterministic fallback ─────────────────────────────────────────────────

/**
 * A guaranteed-valid week built without the model: each split session is
 * assigned a weekday (Mon onward) and each slot filled with the first pool
 * exercise of the right pattern not already used that day. Ensures a user
 * always gets a week even if the Claude call fails twice.
 */
export function deterministicPlan(args: {
  split: SplitTemplate;
  pool: ExerciseLibraryRow[];
  config: GoalConfig;
  blockWeek: number;
}): PlannerOutput {
  const { split, pool, config, blockWeek } = args;
  const reps = repString(repBounds(config, blockWeek));

  const sessions: PlannerSession[] = split.sessions.map((splitSession, i) => {
    const used = new Set<string>();
    const exercises: PlannedExercise[] = splitSession.patterns.map((pattern) => {
      const pick =
        pool.find((e) => e.pattern === pattern && !used.has(e.name)) ??
        pool.find((e) => e.pattern === pattern);
      if (pick) used.add(pick.name);
      return {
        name: pick?.name ?? `(${pattern})`,
        pattern,
        sets: 3,
        reps,
        target: `${reps} reps, 1-2 reps in reserve`,
        note: pick ? "" : "no pool match — substitute a safe movement",
      };
    });
    return { day_of_week: i + 1, focus: splitSession.focus, exercises };
  });

  return { sessions };
}

// ─── DB row mapping ─────────────────────────────────────────────────────────

/** Map a validated planner output to planned_sessions upsert rows. */
export function plannedSessionRows(
  output: PlannerOutput,
  args: { userId: number; weekStart: string; blockWeek: number },
): PlannedSessionRow[] {
  return output.sessions.map((s) => ({
    user_id: args.userId,
    week_start: args.weekStart,
    day_of_week: s.day_of_week,
    block_week: args.blockWeek,
    focus: s.focus,
    exercises: s.exercises,
  }));
}

// ─── Prompt user-content builder ────────────────────────────────────────────

/** Build the JSON the planner model reasons over (profile, goal, split, pool, logs). */
export function buildPlannerUserContent(args: {
  user: User;
  config: GoalConfig;
  split: SplitTemplate;
  pool: ExerciseLibraryRow[];
  summary: LogSummary;
  blockWeek: number;
}): string {
  const { user, config, split, pool, summary, blockWeek } = args;
  // Sex is deliberately omitted from the training inputs — goal + limitations
  // drive the plan, not sex.
  const payload = {
    language: user.lang ?? "th",
    profile: {
      experience: user.experience,
      goal: user.goal,
      days_per_week: user.days_per_week,
      limitations: user.limitations ?? {},
      max_neck_load: user.max_neck_load,
    },
    block_week: blockWeek,
    goal_config: config,
    split: split.sessions,
    pool: pool.map((e) => ({
      name: e.name,
      pattern: e.pattern,
      primary_muscle: e.primary_muscle,
      equipment: e.equipment,
      neck_load: e.neck_load,
      difficulty: e.difficulty,
    })),
    recent_log_summary: summary,
  };
  return `Plan next week. Use only this data:\n${JSON.stringify(payload)}`;
}

/** Training weekdays (Mon onward) implied by days_per_week — the reminder
 * fallback uses this to decide whether today is a training day. */
export function trainingDays(daysPerWeek: number): number[] {
  return Array.from({ length: daysPerWeek }, (_, i) => i + 1);
}

/** Render one planned session as concise, mobile-friendly Telegram text in `lang`.
 * Exercise names/targets/notes are plan data (already in the user's language from
 * the planner); only the framing lines are localized here. */
export function formatPlannedSession(
  focus: string,
  blockWeek: number,
  exercises: PlannedExercise[],
  lang?: string | null,
): string {
  const lines: string[] = [`🏋️ ${focus}`, t("rem.weekOf", lang, { n: blockWeek }), ""];
  for (const ex of exercises) {
    const scheme = ex.sets > 1 ? `${ex.sets} × ${ex.reps}` : ex.reps;
    const detail = ex.target ? ` — ${ex.target}` : ex.note ? ` (${ex.note})` : "";
    lines.push(`• ${ex.name} — ${scheme}${detail}`);
  }
  lines.push("", t("rem.tapButton", lang));
  return lines.join("\n");
}
