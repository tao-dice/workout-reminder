// Edge Function: workout-reminder. Invoked each morning by pg_cron. For every
// active user it looks up today's planned session (planned_sessions, keyed by
// this week's Monday + today's weekday), sends it with the inline feedback
// keyboard, and writes a workout_log row (completed = null) so the reply can be
// matched to it. Multi-user — no hardcoded chat id.
//
// If a user has a plan this week but nothing for today, it's a rest day and we
// stay quiet. If a user has NO plan at all this week (planning failed/missed),
// they still get a safe deterministic fallback so they always get something.
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { requireEnv } from "../_shared/env.ts";
import { FEEDBACK_KEYBOARD, sendMessage } from "../_shared/telegram.ts";
import { formatPlannedSession } from "../_shared/planner.ts";
import { isoDayOfWeek, mondayOf, toISODate } from "../_shared/dates.ts";
import type { PlannedExercise, User } from "../_shared/types.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

type PlannedRow = {
  id: number | string;
  day_of_week: number;
  block_week: number;
  focus: string;
  exercises: PlannedExercise[];
};

// A neck-safe, equipment-light fallback for users with no plan this week.
const FALLBACK_SESSION: { focus: string; exercises: PlannedExercise[] } = {
  focus: "Full body (fallback)",
  exercises: [
    { name: "Bodyweight squat", pattern: "squat", sets: 3, reps: "12-15" },
    { name: "Incline push-up", pattern: "horizontal_push", sets: 3, reps: "10-12" },
    { name: "Glute bridge", pattern: "hip_extension", sets: 3, reps: "15" },
    { name: "Band row", pattern: "horizontal_pull", sets: 3, reps: "12-15" },
    { name: "Dead bug", pattern: "core", sets: 3, reps: "10 each" },
  ],
};

Deno.serve(async () => {
  try {
    const token = requireEnv("TELEGRAM_BOT_TOKEN");
    const supabase = createClient(
      requireEnv("SUPABASE_URL"),
      requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
    );

    const now = new Date();
    const weekStart = toISODate(mondayOf(now));
    const today = toISODate(now);
    const todayDow = isoDayOfWeek(now);

    const { data: users, error: usersErr } = await supabase
      .from("users")
      .select("*")
      .eq("is_active", true);
    if (usersErr) throw new Error(`users query failed: ${usersErr.message}`);

    const results: { user_id: number; status: string }[] = [];
    for (const user of (users ?? []) as User[]) {
      results.push(await remindUser(supabase, token, user, { weekStart, today, todayDow }));
    }

    return json({ ok: true, sent: results.filter((r) => r.status === "sent" || r.status === "fallback").length, results });
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown error";
    console.error(message);
    return json({ ok: false, error: message }, 500);
  }
});

async function remindUser(
  supabase: SupabaseClient,
  token: string,
  user: User,
  ctx: { weekStart: string; today: string; todayDow: number },
): Promise<{ user_id: number; status: string }> {
  const uid = user.telegram_user_id;
  try {
    const { data: rows, error } = await supabase
      .from("planned_sessions")
      .select("id, day_of_week, block_week, focus, exercises")
      .eq("user_id", uid)
      .eq("week_start", ctx.weekStart);
    if (error) throw new Error(`planned_sessions query failed: ${error.message}`);

    const week = (rows ?? []) as PlannedRow[];
    const todays = week.find((r) => r.day_of_week === ctx.todayDow);

    if (todays) {
      const text = formatPlannedSession(todays.focus, todays.block_week, todays.exercises ?? []);
      await sendMessage(token, user.chat_id, text, FEEDBACK_KEYBOARD);
      await insertLog(supabase, uid, ctx.today, todays.id);
      return { user_id: uid, status: "sent" };
    }

    if (week.length > 0) {
      // Plan exists this week but not today → rest day. Stay quiet.
      return { user_id: uid, status: "rest" };
    }

    // No plan this week at all → safe fallback so they always get something.
    const text = formatPlannedSession(FALLBACK_SESSION.focus, 1, FALLBACK_SESSION.exercises);
    await sendMessage(token, user.chat_id, text, FEEDBACK_KEYBOARD);
    await insertLog(supabase, uid, ctx.today, null);
    return { user_id: uid, status: "fallback" };
  } catch (err) {
    console.error(`remindUser ${uid}: ${err instanceof Error ? err.message : "error"}`);
    return { user_id: uid, status: "error" };
  }
}

async function insertLog(
  supabase: SupabaseClient,
  userId: number,
  sessionDate: string,
  plannedId: number | string | null,
): Promise<void> {
  const { error } = await supabase
    .from("workout_log")
    .insert({ user_id: userId, session_date: sessionDate, planned_id: plannedId, completed: null });
  if (error) throw new Error(`workout_log insert failed: ${error.message}`);
}
