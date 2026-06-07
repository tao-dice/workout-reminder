import { type BlockWeek, type DayPlan } from "./program.ts";

/**
 * Build the Telegram message body for a day's workout. Plain text (no parse_mode)
 * so there's nothing to escape; concise and mobile-friendly (well under 25 lines).
 */
export function formatMessage(plan: DayPlan, blockWeek: BlockWeek): string {
  const lines: string[] = [
    `🏋️ ${plan.focus}`,
    `Week ${blockWeek.week} · ${blockWeek.style} · ${blockWeek.reps} reps`,
    blockWeek.guidance,
    "",
  ];

  for (const ex of plan.exercises) {
    // "3 × 12" for normal sets; bare scheme for one-off entries like cardio.
    const scheme = ex.sets > 1 ? `${ex.sets} × ${ex.reps}` : ex.reps;
    lines.push(`• ${ex.name} — ${scheme}${ex.note ? ` (${ex.note})` : ""}`);
  }

  if (plan.note) {
    lines.push("", `ℹ️ ${plan.note}`);
  }

  return lines.join("\n");
}
