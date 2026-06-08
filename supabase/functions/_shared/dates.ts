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
