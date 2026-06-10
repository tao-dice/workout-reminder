// Edge Function: telegram-webhook. Drives onboarding (a state machine keyed on
// users.onboarding_state), records daily-message feedback from the inline
// keyboard, and handles /deleteme. Deploy with verify_jwt = false — Telegram
// sends no JWT; it's authenticated by the X-Telegram-Bot-Api-Secret-Token header.
//
// This is the new multi-user webhook required by workout-update-v4.md. The older
// single-recipient workout-webhook is left untouched.
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { getEnv, requireEnv } from "../_shared/env.ts";
import {
  handleOnboarding,
  ISO_NOW_PLACEHOLDER,
  type OnboardingCtx,
  startOnboarding,
  STATES,
} from "../_shared/onboarding.ts";
import { answerCallbackQuery, feedbackToLog, sendMessage } from "../_shared/telegram.ts";
import { t } from "../_shared/i18n.ts";
import type { GoalTemplate, User } from "../_shared/types.ts";
import { fromISODate, isoDayOfWeek, localWallClock, mondayOf, toISODate } from "../_shared/dates.ts";

Deno.serve(async (req) => {
  try {
    // Authenticate the caller as Telegram, when a secret is configured.
    const secret = getEnv("TELEGRAM_WEBHOOK_SECRET");
    if (secret && req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== secret) {
      return new Response("forbidden", { status: 403 });
    }

    const token = requireEnv("TELEGRAM_BOT_TOKEN");
    const supabase = createClient(
      requireEnv("SUPABASE_URL"),
      requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
    );

    const update = await req.json().catch(() => ({}));

    if (update.callback_query) {
      await handleCallback(supabase, token, update.callback_query);
    } else if (update.message) {
      await handleMessage(supabase, token, update.message);
    }

    // Always 200 quickly so Telegram doesn't retry; errors are logged server-side.
    return new Response("ok", { status: 200 });
  } catch (err) {
    console.error(err instanceof Error ? err.message : "unknown error");
    return new Response("error", { status: 500 });
  }
});

// ─── Message handling ───────────────────────────────────────────────────────

async function handleMessage(
  supabase: SupabaseClient,
  token: string,
  msg: { chat?: { id: number }; from?: { id: number }; text?: string },
): Promise<void> {
  const chatId = msg.chat?.id;
  const userId = msg.from?.id;
  const text = (msg.text ?? "").trim();
  if (!chatId || !userId) return;

  if (text === "/start") {
    await beginOnboarding(supabase, token, userId, chatId);
    return;
  }
  if (text === "/deleteme") {
    await deleteUser(supabase, token, userId, chatId);
    return;
  }
  // Any other text is treated as onboarding input for the user's current step.
  await driveOnboarding(supabase, token, userId, chatId, text);
}

async function beginOnboarding(
  supabase: SupabaseClient,
  token: string,
  userId: number,
  chatId: number,
): Promise<void> {
  const result = startOnboarding();
  // Upsert the user row, resetting onboarding to the start.
  const { error } = await supabase.from("users").upsert(
    { telegram_user_id: userId, chat_id: chatId, ...result.updates },
    { onConflict: "telegram_user_id" },
  );
  if (error) throw new Error(`users upsert failed: ${error.message}`);
  await sendMessage(token, chatId, result.reply, result.keyboard);
}

async function driveOnboarding(
  supabase: SupabaseClient,
  token: string,
  userId: number,
  chatId: number,
  input: string,
): Promise<void> {
  const user = await loadUser(supabase, userId);
  if (!user || !user.onboarding_state || user.onboarding_state === STATES.DONE) {
    await sendMessage(token, chatId, t("wh.restart", user?.lang));
    return;
  }

  const ctx = await onboardingCtx(supabase);
  const result = handleOnboarding(user.onboarding_state, input, user, ctx);
  if (result.error) {
    await sendMessage(token, chatId, result.reply, result.keyboard);
    return;
  }

  // Persist updates, substituting the consent-timestamp sentinel for a real time.
  const updates = { ...result.updates };
  if (updates.consent_at === ISO_NOW_PLACEHOLDER) updates.consent_at = new Date().toISOString();

  if (result.done) {
    // Decide whether today's reminder window has already passed in the user's
    // local timezone (reminder_hour/minute were saved on the previous step, so
    // they're on the loaded `user`). If passed, stamp last_reminded_on = today
    // so the dispatcher skips today and starts tomorrow; otherwise leave it null
    // so the dispatcher still sends today once the time arrives.
    const tz = user.timezone ?? "Asia/Bangkok";
    const { date: localDate, hour, minute } = localWallClock(new Date(), tz);
    const chosenMin = (user.reminder_hour ?? 0) * 60 + (user.reminder_minute ?? 0);
    const nowMin = hour * 60 + minute;
    updates.last_reminded_on = nowMin >= chosenMin ? localDate : null;
  }

  const { error } = await supabase
    .from("users")
    .update(updates)
    .eq("telegram_user_id", userId);
  if (error) throw new Error(`users update failed: ${error.message}`);

  await sendMessage(token, chatId, result.reply, result.keyboard);

  if (result.done) {
    // Fire-and-forget: schedules background generation, returns immediately.
    generateFirstWeek(userId);
  }
}

// ─── Callback (inline button) handling ──────────────────────────────────────

async function handleCallback(
  supabase: SupabaseClient,
  token: string,
  cq: { id: string; data?: string; from?: { id: number }; message?: { chat?: { id: number } } },
): Promise<void> {
  const data = cq.data ?? "";
  const userId = cq.from?.id;
  const chatId = cq.message?.chat?.id;
  await answerCallbackQuery(token, cq.id);
  if (!userId || !chatId) return;

  if (data.startsWith("fb:")) {
    await recordFeedback(supabase, token, userId, chatId, data);
    return;
  }
  // Otherwise it's an onboarding button — same path as a text input.
  await driveOnboarding(supabase, token, userId, chatId, data);
}

async function recordFeedback(
  supabase: SupabaseClient,
  token: string,
  userId: number,
  chatId: number,
  data: string,
): Promise<void> {
  const patch = feedbackToLog(data);
  if (!patch) return;

  const { lang, timezone } = await loadLangTz(supabase, userId);
  // Match by the user's LOCAL date: the reminder logs session_date in the user's
  // timezone, so a bare-UTC date here would miss the row near local midnight.
  const { date: today } = localWallClock(new Date(), timezone ?? "Asia/Bangkok");
  // Update today's row if the reminder already created one; otherwise insert.
  const { data: existing, error: selErr } = await supabase
    .from("workout_log")
    .select("id")
    .eq("user_id", userId)
    .eq("session_date", today)
    .limit(1);
  if (selErr) throw new Error(`workout_log select failed: ${selErr.message}`);

  if (existing && existing.length > 0) {
    const { error } = await supabase.from("workout_log").update(patch).eq("id", existing[0].id);
    if (error) throw new Error(`workout_log update failed: ${error.message}`);
  } else {
    // No reminder row yet today (feedback arrived first). day_focus is a legacy
    // NOT NULL column, so source it from today's planned session if there is one.
    const dayFocus = (await loadTodaysFocus(supabase, userId, today)) ?? "Workout";
    const { error } = await supabase
      .from("workout_log")
      .insert({ user_id: userId, session_date: today, day_focus: dayFocus, ...patch });
    if (error) throw new Error(`workout_log insert failed: ${error.message}`);
  }

  const ack = data === "fb:neck_tight" ? t("wh.feedbackNeck", lang) : t("wh.feedbackLogged", lang);
  await sendMessage(token, chatId, ack);
}

// ─── /deleteme ──────────────────────────────────────────────────────────────

async function deleteUser(
  supabase: SupabaseClient,
  token: string,
  userId: number,
  chatId: number,
): Promise<void> {
  // Read the language before the row is gone, so the goodbye is in their language.
  const lang = await loadLang(supabase, userId);
  // Delete dependent rows first in case FK cascade isn't configured.
  await supabase.from("workout_log").delete().eq("user_id", userId);
  await supabase.from("planned_sessions").delete().eq("user_id", userId);
  const { error } = await supabase.from("users").delete().eq("telegram_user_id", userId);
  if (error) throw new Error(`users delete failed: ${error.message}`);
  await sendMessage(token, chatId, t("wh.deleted", lang));
}

// ─── Helpers ────────────────────────────────────────────────────────────────

async function loadUser(supabase: SupabaseClient, userId: number): Promise<User | null> {
  const { data, error } = await supabase
    .from("users")
    .select("*")
    .eq("telegram_user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`users query failed: ${error.message}`);
  return (data as User) ?? null;
}

/** Just the user's language (best-effort) — used for one-off acks without a full load. */
async function loadLang(supabase: SupabaseClient, userId: number): Promise<string | null> {
  const { data } = await supabase
    .from("users")
    .select("lang")
    .eq("telegram_user_id", userId)
    .maybeSingle();
  return (data?.lang as string) ?? null;
}

/** The user's planned-session focus for a local date (its local week + weekday), if any. */
async function loadTodaysFocus(
  supabase: SupabaseClient,
  userId: number,
  localDate: string,
): Promise<string | null> {
  const localMidnight = fromISODate(localDate);
  const { data } = await supabase
    .from("planned_sessions")
    .select("focus")
    .eq("user_id", userId)
    .eq("week_start", toISODate(mondayOf(localMidnight)))
    .eq("day_of_week", isoDayOfWeek(localMidnight))
    .limit(1);
  return (data?.[0]?.focus as string) ?? null;
}

/** Language + timezone (best-effort) — feedback needs the tz to match the local date. */
async function loadLangTz(
  supabase: SupabaseClient,
  userId: number,
): Promise<{ lang: string | null; timezone: string | null }> {
  const { data } = await supabase
    .from("users")
    .select("lang, timezone")
    .eq("telegram_user_id", userId)
    .maybeSingle();
  return { lang: (data?.lang as string) ?? null, timezone: (data?.timezone as string) ?? null };
}

async function onboardingCtx(supabase: SupabaseClient): Promise<OnboardingCtx> {
  const { data, error } = await supabase.from("goal_templates").select("goal, display_name");
  if (error) throw new Error(`goal_templates query failed: ${error.message}`);
  const goals = ((data ?? []) as Pick<GoalTemplate, "goal" | "display_name">[]).map((g) => ({
    key: g.goal,
    label: g.display_name ?? g.goal,
  }));
  return { goals };
}

/**
 * Kick off first-week plan generation (for the CURRENT week the user is already
 * in) WITHOUT blocking the webhook's reply to Telegram, so Telegram still gets a
 * fast 200 and doesn't retry the update.
 *
 * The internal invoke is authenticated with the service-role key from the
 * environment (never hardcoded) — weekly-planner has verify_jwt on, so an
 * unauthenticated call is rejected with 401. We send it as both Authorization
 * (bearer) and apikey, the headers the Supabase functions gateway expects.
 *
 * Errors are swallowed: a planning hiccup must not fail onboarding, and the
 * Sunday cron still covers the upcoming week.
 */
function generateFirstWeek(userId: number): void {
  const task = (async () => {
    try {
      const serviceKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
      const url = `${requireEnv("SUPABASE_URL")}/functions/v1/weekly-planner`;
      const res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${serviceKey}`,
          apikey: serviceKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ user_id: userId, current_week: true }),
      });
      if (!res.ok) {
        console.error(`first-week generation returned ${res.status} for user ${userId}`);
      }
    } catch (err) {
      console.error(
        `first-week generation failed for user ${userId}: ${err instanceof Error ? err.message : "error"}`,
      );
    }
  })();

  // Let the Edge Runtime keep the instance alive until the task finishes even
  // though we've already responded to Telegram. Outside Supabase (e.g. tests)
  // there's no EdgeRuntime; the promise simply runs detached.
  const runtime = (globalThis as {
    EdgeRuntime?: { waitUntil(p: Promise<unknown>): void };
  }).EdgeRuntime;
  runtime?.waitUntil(task);
}
