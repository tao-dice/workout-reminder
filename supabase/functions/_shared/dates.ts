// Calendar helpers shared by the planner and reminder. All math is on UTC
// calendar days so it's timezone-stable (the cron jobs fire at fixed UTC hours).

const MS_PER_DAY = 86_400_000;

/** UTC-midnight epoch for a date, dropping the time-of-day component. */
export function utcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** Format a date as YYYY-MM-DD in UTC. */
export function toISODate(date: Date): string {
  return new Date(utcDay(date)).toISOString().slice(0, 10);
}

/** Parse a YYYY-MM-DD string at UTC midnight. */
export function fromISODate(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

/** ISO weekday: 1 = Monday … 7 = Sunday (JS getUTCDay is 0 = Sun … 6 = Sat). */
export function isoDayOfWeek(date: Date): number {
  const dow = date.getUTCDay();
  return dow === 0 ? 7 : dow;
}

/** The Monday (00:00 UTC) of the calendar week containing `date`. */
export function mondayOf(date: Date): Date {
  const offsetDays = isoDayOfWeek(date) - 1; // Mon -> 0, Sun -> 6
  return new Date(utcDay(date) - offsetDays * MS_PER_DAY);
}

/**
 * The Monday of the week *after* `date` — the week the Sunday-evening planner
 * builds for. Run on any day, it returns the next upcoming Monday.
 */
export function nextWeekStart(date: Date): Date {
  return new Date(utcDay(mondayOf(date)) + 7 * MS_PER_DAY);
}

/** Whole weeks between `anchor` and `date` (calendar days / 7, floored). */
export function fullWeeksSince(anchor: Date, date: Date): number {
  const days = Math.floor((utcDay(date) - utcDay(anchor)) / MS_PER_DAY);
  return Math.floor(days / 7);
}

/**
 * Block week (1–4) for `date`, cycling every 4 weeks from `anchor`.
 * ((n % 4) + 4) % 4 keeps the index valid even for dates before the anchor.
 */
export function blockWeekFor(anchor: Date, date: Date): number {
  const weeks = fullWeeksSince(anchor, date);
  return (((weeks % 4) + 4) % 4) + 1;
}

/**
 * Wall-clock parts for an instant in an IANA timezone: the local calendar date
 * (YYYY-MM-DD) plus the local hour/minute. Used by the dispatcher to gate each
 * user's reminder on their own local time, and by onboarding's "send today?"
 * decision. Combine with `fromISODate(date)` to reuse the UTC-based weekday/Monday
 * helpers against the local calendar day.
 */
export function localWallClock(
  date: Date,
  timeZone: string,
): { date: string; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    hour: Number(get("hour")),
    minute: Number(get("minute")),
  };
}
