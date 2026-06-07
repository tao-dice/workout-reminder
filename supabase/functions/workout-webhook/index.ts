// Stretch goal: Telegram webhook handler. Reply "done" to the bot and it marks
// the most recent workout_log row as completed. Single-recipient only.
//
// Register with verify_jwt = false (Telegram sends no JWT) and a secret token:
//   setWebhook?url=<fn-url>&secret_token=<TELEGRAM_WEBHOOK_SECRET>
import { createClient } from "jsr:@supabase/supabase-js@2";

function requireEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

Deno.serve(async (req) => {
  try {
    // Verify the request is really from Telegram, if a secret is configured.
    const secret = Deno.env.get("TELEGRAM_WEBHOOK_SECRET");
    if (secret && req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== secret) {
      return new Response("forbidden", { status: 403 });
    }

    const chatId = requireEnv("TELEGRAM_CHAT_ID");
    const update = await req.json().catch(() => ({}));
    const msg = update?.message;
    const fromChat = String(msg?.chat?.id ?? "");
    const text = String(msg?.text ?? "").trim().toLowerCase();

    // Ignore anyone who isn't the single configured recipient.
    if (fromChat !== chatId) return new Response("ok", { status: 200 });

    if (text === "done") {
      const supabase = createClient(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"));
      const { data, error } = await supabase
        .from("workout_log")
        .select("id")
        .order("sent_at", { ascending: false })
        .limit(1);
      if (error) throw new Error(error.message);

      if (data && data.length > 0) {
        const { error: upErr } = await supabase
          .from("workout_log")
          .update({ status: "done" })
          .eq("id", data[0].id);
        if (upErr) throw new Error(upErr.message);
      }
    }

    return new Response("ok", { status: 200 });
  } catch (err) {
    console.error(err instanceof Error ? err.message : "unknown error");
    return new Response("error", { status: 500 });
  }
});
