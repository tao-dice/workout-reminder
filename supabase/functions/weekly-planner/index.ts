// Edge Function: weekly-planner. Scheduled Sunday 18:00 UTC (pg_cron). For each
// active user it builds next week's training:
//   1. load user + their goal_templates row + the split_templates row their
//      days_per_week maps to
//   2. compute next week's week_start + block_week from anchor_start
//   3. build the neck/limitation-safe exercise pool (IN CODE)
//   4. summarise the last ~3 weeks of workout_log
//   5. ask Claude for a strict-JSON week
//   6. validate IN CODE (every pick from the pool; slots/days/reps in range);
//      retry once, then fall back to a deterministic pick so a week is never missed
//   7. upsert into planned_sessions
//
// Secrets (ANTHROPIC_API_KEY, PLANNER_MODEL, Telegram) come from the env/Vault.
// PII (names, metrics) is never logged.
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { requireEnv } from "../_shared/env.ts";
import { callPlanner } from "../_shared/claude.ts";
import {
  buildExercisePool,
  buildPlannerUserContent,
  currentWeekContextFor,
  deterministicPlan,
  PLANNER_SYSTEM_PROMPT,
  plannedSessionRows,
  splitNameForUser,
  summariseLogs,
  validatePlan,
  weekContextFor,
} from "../_shared/planner.ts";
import type {
  ExerciseLibraryRow,
  GoalTemplate,
  PlannerOutput,
  SplitTemplate,
  User,
  WorkoutLogRow,
} from "../_shared/types.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const LOG_LOOKBACK_DAYS = 21;

Deno.serve(async (req) => {
  try {
    const supabase = createClient(
      requireEnv("SUPABASE_URL"),
      requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
    );

    // Optional single-user mode: the webhook posts {user_id, current_week:true}
    // to build one user's first plan for the week they're already in, right after
    // onboarding. No body = the scheduled all-active-users run for next week.
    const body = await req.json().catch(() => ({}));
    const onlyUserId = typeof body?.user_id === "number" ? body.user_id : null;
    const currentWeek = body?.current_week === true;

    let query = supabase.from("users").select("*").eq("is_active", true);
    if (onlyUserId !== null) query = query.eq("telegram_user_id", onlyUserId);
    const { data: users, error: usersErr } = await query;
    if (usersErr) throw new Error(`users query failed: ${usersErr.message}`);

    // Cache shared reference data once per run.
    const library = await loadLibrary(supabase);

    const results: { user_id: number; status: string; sessions?: number }[] = [];
    for (const user of (users ?? []) as User[]) {
      results.push(await planForUser(supabase, user, library, currentWeek));
    }

    return json({ ok: true, planned: results.length, results });
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown error";
    console.error(message);
    return json({ ok: false, error: message }, 500);
  }
});

async function planForUser(
  supabase: SupabaseClient,
  user: User,
  library: ExerciseLibraryRow[],
  currentWeek: boolean,
): Promise<{ user_id: number; status: string; sessions?: number }> {
  try {
    if (!user.goal || !user.days_per_week) {
      return { user_id: user.telegram_user_id, status: "skipped:incomplete-profile" };
    }

    const goal = await loadGoal(supabase, user.goal);
    if (!goal) return { user_id: user.telegram_user_id, status: "skipped:no-goal-template" };

    const splitName = splitNameForUser(goal.config, user.days_per_week);
    const split = splitName ? await loadSplit(supabase, splitName) : null;
    if (!split) return { user_id: user.telegram_user_id, status: "skipped:no-split-template" };

    const { weekStart, blockWeek } = currentWeek
      ? currentWeekContextFor(user, new Date())
      : weekContextFor(user, new Date());
    const pool = buildExercisePool(library, user);
    if (pool.length === 0) {
      return { user_id: user.telegram_user_id, status: "skipped:empty-pool" };
    }

    const logs = await loadRecentLogs(supabase, user.telegram_user_id);
    const summary = summariseLogs(logs);
    const userContent = buildPlannerUserContent({ user, config: goal.config, split, pool, summary, blockWeek });

    const plan = await planWithRetryThenFallback({ split, pool, config: goal.config, blockWeek, userContent });

    const rows = plannedSessionRows(plan.output, { userId: user.telegram_user_id, weekStart, blockWeek });
    const { error: upsertErr } = await supabase
      .from("planned_sessions")
      .upsert(rows, { onConflict: "user_id,week_start,day_of_week" });
    if (upsertErr) throw new Error(`planned_sessions upsert failed: ${upsertErr.message}`);

    return { user_id: user.telegram_user_id, status: plan.source, sessions: rows.length };
  } catch (err) {
    // One user's failure must not abort the whole run.
    console.error(`planForUser ${user.telegram_user_id}: ${err instanceof Error ? err.message : "error"}`);
    return { user_id: user.telegram_user_id, status: "error" };
  }
}

/** Try the model (up to 2 attempts, validated each time); fall back deterministically. */
async function planWithRetryThenFallback(args: {
  split: SplitTemplate;
  pool: ExerciseLibraryRow[];
  config: GoalTemplate["config"];
  blockWeek: number;
  userContent: string;
}): Promise<{ output: PlannerOutput; source: string }> {
  const { split, pool, config, blockWeek, userContent } = args;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const output = await callPlanner({ system: PLANNER_SYSTEM_PROMPT, userContent });
      const result = validatePlan(output, { pool, split, config, blockWeek });
      if (result.valid) return { output, source: `claude:attempt-${attempt}` };
      console.error(`planner validation failed (attempt ${attempt}): ${result.errors.join("; ")}`);
    } catch (err) {
      console.error(`planner call failed (attempt ${attempt}): ${err instanceof Error ? err.message : "error"}`);
    }
  }
  return { output: deterministicPlan({ split, pool, config, blockWeek }), source: "fallback:deterministic" };
}

// ─── Data loaders ───────────────────────────────────────────────────────────

async function loadLibrary(supabase: SupabaseClient): Promise<ExerciseLibraryRow[]> {
  const { data, error } = await supabase.from("exercise_library").select("*").eq("is_active", true);
  if (error) throw new Error(`exercise_library query failed: ${error.message}`);
  return (data ?? []) as ExerciseLibraryRow[];
}

async function loadGoal(supabase: SupabaseClient, goal: string): Promise<GoalTemplate | null> {
  const { data, error } = await supabase.from("goal_templates").select("*").eq("goal", goal).maybeSingle();
  if (error) throw new Error(`goal_templates query failed: ${error.message}`);
  return (data as GoalTemplate) ?? null;
}

async function loadSplit(supabase: SupabaseClient, name: string): Promise<SplitTemplate | null> {
  const { data, error } = await supabase.from("split_templates").select("*").eq("name", name).maybeSingle();
  if (error) throw new Error(`split_templates query failed: ${error.message}`);
  return (data as SplitTemplate) ?? null;
}

async function loadRecentLogs(supabase: SupabaseClient, userId: number): Promise<WorkoutLogRow[]> {
  const since = new Date(Date.now() - LOG_LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10);
  const { data, error } = await supabase
    .from("workout_log")
    .select("*")
    .eq("user_id", userId)
    .gte("session_date", since)
    .order("session_date", { ascending: false });
  if (error) throw new Error(`workout_log query failed: ${error.message}`);
  return (data ?? []) as WorkoutLogRow[];
}
