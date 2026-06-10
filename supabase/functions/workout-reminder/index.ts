// Edge Function: workout-reminder. A dispatcher invoked every 15 minutes by
// pg_cron. The entire "due now" decision is made in SQL, in each user's own
// timezone, by public.due_workout_reminders() (see migration 20260609010000):
// is_active, local wall-clock time >= the user's reminder time, not already
// reminded on the user's local date today, and a planned_sessions row for the
// local week_start + local ISO weekday. This function only acts on the rows that
// query returns — it sends the session with the inline feedback keyboard, writes
// a workout_log row (completed = null) so the reply can be matched to it, and
// stamps last_reminded_on to the user's local date to prevent a second send the
// same day. Multi-user — no hardcoded chat id, and no UTC time comparison here.
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { requireEnv } from "../_shared/env.ts";
import { feedbackKeyboard, sendMessage } from "../_shared/telegram.ts";
import { formatPlannedSession } from "../_shared/planner.ts";
import type { PlannedExercise } from "../_shared/types.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// One row from due_workout_reminders(): a user who is due right now, plus the
// planned session to send and their local date (for the log + the stamp).
type DueReminder = {
  telegram_user_id: number;
  chat_id: number | string;
  lang: string | null;
  planned_id: number | string;
  block_week: number;
  focus: string;
  exercises: PlannedExercise[] | null;
  local_date: string; // YYYY-MM-DD in the user's timezone
};

Deno.serve(async () => {
  try {
    const token = requireEnv("TELEGRAM_BOT_TOKEN");
    const supabase = createClient(
      requireEnv("SUPABASE_URL"),
      requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
    );

    // The database decides who is due, in each user's timezone. No bare-UTC
    // comparison happens anywhere in this dispatcher.
    const { data: due, error } = await supabase.rpc("due_workout_reminders");
    if (error) throw new Error(`due_workout_reminders failed: ${error.message}`);

    const results: { user_id: number; status: string }[] = [];
    for (const row of (due ?? []) as DueReminder[]) {
      results.push(await remindUser(supabase, token, row));
    }

    return json({ ok: true, sent: results.filter((r) => r.status === "sent").length, results });
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown error";
    console.error(message);
    return json({ ok: false, error: message }, 500);
  }
});

async function remindUser(
  supabase: SupabaseClient,
  token: string,
  due: DueReminder,
): Promise<{ user_id: number; status: string }> {
  const uid = due.telegram_user_id;
  try {
    const text = formatPlannedSession(due.focus, due.block_week, due.exercises ?? [], due.lang);
    await sendMessage(token, due.chat_id, text, feedbackKeyboard(due.lang));
    await insertLog(supabase, uid, due.local_date, due.planned_id, due.focus);
    await stampReminded(supabase, uid, due.local_date);
    return { user_id: uid, status: "sent" };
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
  dayFocus: string,
): Promise<void> {
  // day_focus is a legacy NOT NULL column — populate it from the planned session.
  const { error } = await supabase
    .from("workout_log")
    .insert({
      user_id: userId,
      session_date: sessionDate,
      planned_id: plannedId,
      day_focus: dayFocus,
      completed: null,
    });
  if (error) throw new Error(`workout_log insert failed: ${error.message}`);
}

/** Record the local date of this send so the user isn't reminded again today. */
async function stampReminded(
  supabase: SupabaseClient,
  userId: number,
  localDate: string,
): Promise<void> {
  const { error } = await supabase
    .from("users")
    .update({ last_reminded_on: localDate })
    .eq("telegram_user_id", userId);
  if (error) throw new Error(`users last_reminded_on update failed: ${error.message}`);
}
