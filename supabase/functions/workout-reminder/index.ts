// Edge Function: builds today's workout message, sends it via the Telegram Bot
// API, and logs the send to public.workout_log. Invoked weekday mornings by the
// pg_cron job (see supabase/migrations). Run with Deno on Supabase Edge Runtime.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { getTodaysWorkout } from "../_shared/schedule.ts";
import { formatMessage } from "../_shared/format.ts";
import { getConfiguredAnchor } from "../_shared/config.ts";

/** Read a required env var or throw loudly — never fall back to a placeholder. */
function requireEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async () => {
  try {
    const token = requireEnv("TELEGRAM_BOT_TOKEN");
    const chatId = requireEnv("TELEGRAM_CHAT_ID");

    const now = new Date();
    const workout = getTodaysWorkout(now, getConfiguredAnchor());
    if (!workout) {
      return json({ ok: true, skipped: "weekend" });
    }

    const text = formatMessage(workout.plan, workout.blockWeek);

    // Send to Telegram. The token only ever appears in the URL — never logged.
    const tgRes = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    const tgJson = await tgRes.json().catch(() => ({}));
    if (!tgRes.ok || !tgJson.ok) {
      throw new Error(`Telegram sendMessage failed: ${tgJson.description ?? tgRes.status}`);
    }

    // Log the successful send. SUPABASE_URL / SERVICE_ROLE_KEY are auto-injected.
    const supabase = createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"));
    const { error } = await supabase.from("workout_log").insert({
      day_focus: workout.plan.focus,
      block_week: workout.blockWeek.week,
      status: "sent",
    });
    if (error) throw new Error(`workout_log insert failed: ${error.message}`);

    return json({ ok: true, focus: workout.plan.focus, blockWeek: workout.blockWeek.week });
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown error";
    console.error(message);
    return json({ ok: false, error: message }, 500);
  }
});
