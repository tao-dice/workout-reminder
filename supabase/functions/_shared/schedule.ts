import { BLOCK_PROGRESSION, WEEKLY_SPLIT, type BlockWeek, type DayPlan } from "./program.ts";
import { getConfiguredAnchor } from "./config.ts";

export type TodaysWorkout = {
  plan: DayPlan;
  blockWeek: BlockWeek;
  date: Date;
};

const MS_PER_DAY = 86_400_000;

/** UTC-midnight epoch for a date, dropping the time-of-day component. */
function utcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/**
 * Whole weeks between `anchor` and `date` (calendar days / 7, floored).
 * Computed on UTC calendar days so the result is timezone-stable. The cron job
 * fires at 01:00 UTC (= 08:00 Asia/Bangkok), which is the same calendar day in
 * both zones, so the UTC weekday/week match the intended Bangkok day.
 */
export function fullWeeksSince(anchor: Date, date: Date): number {
  const days = Math.floor((utcDay(date) - utcDay(anchor)) / MS_PER_DAY);
  return Math.floor(days / 7);
}

/** Block week (1–4) for `date`, cycling every 4 weeks from `anchor`. */
export function getBlockWeek(date: Date, anchor: Date = getConfiguredAnchor()): BlockWeek {
  const weeks = fullWeeksSince(anchor, date);
  // ((n % 4) + 4) % 4 keeps the index in 0–3 even for dates before the anchor.
  const index = (((weeks % 4) + 4) % 4) + 1;
  return BLOCK_PROGRESSION[index];
}

/**
 * The workout for `date`: focus, block-week intensity, and exercises.
 * Returns null on weekends (Sat/Sun) — no message is sent.
 */
export function getTodaysWorkout(date: Date, anchor: Date = getConfiguredAnchor()): TodaysWorkout | null {
  const plan = WEEKLY_SPLIT[date.getUTCDay()];
  if (!plan) return null;
  return { plan, blockWeek: getBlockWeek(date, anchor), date };
}
