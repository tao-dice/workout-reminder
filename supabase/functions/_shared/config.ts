// The Monday that block-week counting starts from. Override per-deployment with
// the ANCHOR_START_DATE env var (format: YYYY-MM-DD). Pick a Monday so the
// 4-week cycle lines up with calendar weeks. 2026-06-01 is a Monday.
export const DEFAULT_ANCHOR_START_DATE = "2026-06-01";

/**
 * Resolve the configured anchor date. Reads ANCHOR_START_DATE from the runtime
 * env (Deno in the Edge Function, Node in tests) and falls back to the default.
 * Parsed at UTC midnight so block-week math is timezone-stable.
 */
export function getConfiguredAnchor(): Date {
  const g = globalThis as { Deno?: { env?: { get(k: string): string | undefined } }; process?: { env?: Record<string, string | undefined> } };
  const raw = g.Deno?.env?.get?.("ANCHOR_START_DATE") ?? g.process?.env?.ANCHOR_START_DATE;
  return new Date(`${raw ?? DEFAULT_ANCHOR_START_DATE}T00:00:00Z`);
}
