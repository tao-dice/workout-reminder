// Telegram Bot API helpers: pure inline-keyboard builders (unit-testable) plus
// thin send wrappers used by the Edge Functions. The bot token only ever
// appears in the request URL and is never logged.

import { t } from "./i18n.ts";

export type InlineButton = { text: string; callback_data: string };
export type InlineKeyboard = { inline_keyboard: InlineButton[][] };

/** Lay buttons out one per row (simple, mobile-friendly). */
export function keyboard(buttons: InlineButton[]): InlineKeyboard {
  return { inline_keyboard: buttons.map((b) => [b]) };
}

/** Lay buttons out in rows of `perRow`. */
export function keyboardGrid(buttons: InlineButton[], perRow: number): InlineKeyboard {
  const rows: InlineButton[][] = [];
  for (let i = 0; i < buttons.length; i += perRow) {
    rows.push(buttons.slice(i, i + perRow));
  }
  return { inline_keyboard: rows };
}

// The inline keyboard attached to each daily reminder, localized to the user's
// language. callback_data is parsed by the webhook (prefix "fb:") into a
// workout_log update — it's language-independent, only the labels change.
export function feedbackKeyboard(lang?: string | null): InlineKeyboard {
  return {
    inline_keyboard: [
      [
        { text: t("fb.done", lang), callback_data: "fb:done" },
        { text: t("fb.hard", lang), callback_data: "fb:hard" },
      ],
      [
        { text: t("fb.justRight", lang), callback_data: "fb:just_right" },
        { text: t("fb.easy", lang), callback_data: "fb:easy" },
      ],
      [{ text: t("fb.neckTight", lang), callback_data: "fb:neck_tight" }],
    ],
  };
}

/** Map a feedback callback to the workout_log columns it sets. */
export function feedbackToLog(
  data: string,
): { completed?: boolean; intensity?: string; neck_status?: string } | null {
  switch (data) {
    case "fb:done":
      return { completed: true };
    case "fb:hard":
      return { completed: true, intensity: "hard" };
    case "fb:just_right":
      return { completed: true, intensity: "just_right" };
    case "fb:easy":
      return { completed: true, intensity: "easy" };
    case "fb:neck_tight":
      return { neck_status: "tight" };
    default:
      return null;
  }
}

// ─── IO wrappers ────────────────────────────────────────────────────────────

export async function sendMessage(
  token: string,
  chatId: number | string,
  text: string,
  replyMarkup?: InlineKeyboard,
): Promise<void> {
  const body: Record<string, unknown> = { chat_id: chatId, text };
  if (replyMarkup) body.reply_markup = replyMarkup;
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.ok) {
    throw new Error(`Telegram sendMessage failed: ${json.description ?? res.status}`);
  }
}

export async function answerCallbackQuery(
  token: string,
  callbackQueryId: string,
  text?: string,
): Promise<void> {
  await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ callback_query_id: callbackQueryId, text: text ?? "" }),
  }).catch(() => {
    // Answering is best-effort; failing to ack must not break the handler.
  });
}
