// Edge Function: workout-reminder. A dispatcher invoked every 15 minutes by
// pg_cron. For every active user it checks, in the user's own timezone, whether
// their chosen reminder time has arrived and they haven't been reminded yet
// today; if so and a planned session exists for today, it sends that session
// with the inline feedback keyboard, writes a workout_log row (completed = null)
// so the reply can be matched to it, and stamps last_reminded_on to prevent a
// second send the same day. Multi-user — no hardcoded chat id.
//
// Selection rule (per active user, evaluated against now() in their timezone):
//   1. reminder_hour/minute are set, and local time >= that wall-clock time;
//   2. last_reminded_on is null OR < the user's local date today;
//   3. a planned_sessions row exists for today's weekday + this local week's
//      Monday. No row → rest day / no plan → stay quiet (and don't stamp).
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { requireEnv } from "../_shared/env.ts";
import { feedbackKeyboard, sendMessage } from "../_shared/telegram.ts";
import { formatPlannedSession } from "../_shared/planner.ts";
import { fromISODate, isoDayOfWeek, localWallClock, mondayOf, toISODate } from "../_shared/dates.ts";
import type { PlannedExercise, User } from "../_shared/types.ts";

const DEFAULT_TZ = "Asia/Bangkok";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

type PlannedRow = {
  id: number | string;
  day_of_week: number;
  block_week: number;
  focus: string;
  exercises: PlannedExercise[];
};

Deno.serve(async () => {
  try {
    const token = requireEnv("TELEGRAM_BOT_TOKEN");
    const supabase = createClient(
      requireEnv("SUPABASE_URL"),
      requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
    );

    const now = new Date();

    const { data: users, error: usersErr } = await supabase
      .from("users")
      .select("*")
      .eq("is_active", true);
    if (usersErr) throw new Error(`users query failed: ${usersErr.message}`);

    const results: { user_id: number; status: string }[] = [];
    for (const user of (users ?? []) as User[]) {
      results.push(await remindUser(supabase, token, user, now));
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
  user: User,
  now: Date,
): Promise<{ user_id: number; status: string }> {
  const uid = user.telegram_user_id;
  try {
    // (1) Needs a configured reminder time.
    if (user.reminder_hour === null || user.reminder_minute === null) {
      return { user_id: uid, status: "no_time" };
    }

    const tz = user.timezone ?? DEFAULT_TZ;
    const { date: localDate, hour, minute } = localWallClock(now, tz);

    // (1) Only after the user's chosen local wall-clock time.
    if (hour * 60 + minute < user.reminder_hour * 60 + user.reminder_minute) {
      return { user_id: uid, status: "too_early" };
    }

    // (2) At most one reminder per local day.
    if (user.last_reminded_on && user.last_reminded_on >= localDate) {
      return { user_id: uid, status: "already_sent" };
    }

    // (3) Must have a planned session for today (local weekday + local week start).
    const localMidnight = fromISODate(localDate);
    const weekStart = toISODate(mondayOf(localMidnight));
    const todayDow = isoDayOfWeek(localMidnight);

    const { data: rows, error } = await supabase
      .from("planned_sessions")
      .select("id, day_of_week, block_week, focus, exercises")
      .eq("user_id", uid)
      .eq("week_start", weekStart)
      .eq("day_of_week", todayDow)
      .limit(1);
    if (error) throw new Error(`planned_sessions query failed: ${error.message}`);

    const todays = (rows ?? [])[0] as PlannedRow | undefined;
    if (!todays) {
      // Rest day / weekend / no plan today → stay quiet. Don't stamp, so a later
      // change (e.g. plan arrives) can still send today.
      return { user_id: uid, status: "rest" };
    }

    const text = formatPlannedSession(todays.focus, todays.block_week, todays.exercises ?? [], user.lang);
    await sendMessage(token, user.chat_id, text, feedbackKeyboard(user.lang));
    await insertLog(supabase, uid, localDate, todays.id);
    await stampReminded(supabase, uid, localDate);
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
): Promise<void> {
  const { error } = await supabase
    .from("workout_log")
    .insert({ user_id: userId, session_date: sessionDate, planned_id: plannedId, completed: null });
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
