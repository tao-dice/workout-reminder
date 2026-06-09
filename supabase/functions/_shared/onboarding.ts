// Pure onboarding state machine for telegram-webhook. The webhook owns IO (DB
// writes, Telegram sends); this module owns the flow, validation, and the reply
// text/keyboards for each step. Driven by users.onboarding_state.
//
// Flow: /start -> consent (18+) -> name -> sex -> age -> height -> weight ->
//       experience -> goal -> days_per_week -> limitations -> reminder_time ->
//       confirm -> (generate first week + activate).

import { keyboard, keyboardGrid, type InlineKeyboard } from "./telegram.ts";
import type { Limitations, User } from "./types.ts";

export const STATES = {
  AWAITING_CONSENT: "awaiting_consent",
  AWAITING_NAME: "awaiting_name",
  AWAITING_SEX: "awaiting_sex",
  AWAITING_AGE: "awaiting_age",
  AWAITING_HEIGHT: "awaiting_height",
  AWAITING_WEIGHT: "awaiting_weight",
  AWAITING_EXPERIENCE: "awaiting_experience",
  AWAITING_GOAL: "awaiting_goal",
  AWAITING_DAYS: "awaiting_days",
  AWAITING_LIMITATIONS: "awaiting_limitations",
  AWAITING_REMINDER_TIME: "awaiting_reminder_time",
  AWAITING_CONFIRM: "awaiting_confirm",
  DONE: "done",
} as const;

const SEXES = ["male", "female", "other"];
const EXPERIENCE = ["beginner", "intermediate", "advanced"];
const DAYS = [3, 4, 5];
const LIMITATION_AREAS = ["none", "neck", "knee", "lower_back", "shoulder", "wrist"];
const NO_NECK_RESTRICTION = 5; // max_neck_load when neck isn't flagged (>= any library neck_load)
const QUICK_TIMES = ["06:00", "07:00", "08:00", "18:00", "20:00"]; // reminder shortcuts

export type OnboardingCtx = {
  // Available goals, from goal_templates. Used to render buttons + validate.
  goals: { key: string; label: string }[];
};

export type OnboardingResult = {
  updates: Partial<User>;
  nextState: string;
  reply: string;
  keyboard?: InlineKeyboard;
  /** True once the user confirmed — webhook should generate week 1 + activate. */
  done?: boolean;
  /** True when the input was rejected; state and updates stay as-is. */
  error?: boolean;
};

// ─── Keyboards ──────────────────────────────────────────────────────────────

const consentKeyboard: InlineKeyboard = keyboard([
  { text: "I agree (18+)", callback_data: "consent:agree" },
]);

const sexKeyboard: InlineKeyboard = keyboardGrid(
  SEXES.map((s) => ({ text: cap(s), callback_data: `sex:${s}` })),
  3,
);

const experienceKeyboard: InlineKeyboard = keyboard(
  EXPERIENCE.map((e) => ({ text: cap(e), callback_data: `exp:${e}` })),
);

const daysKeyboard: InlineKeyboard = keyboardGrid(
  DAYS.map((d) => ({ text: `${d} days`, callback_data: `days:${d}` })),
  3,
);

const limitationsKeyboard: InlineKeyboard = keyboardGrid(
  LIMITATION_AREAS.map((a) => ({ text: cap(a.replace("_", " ")), callback_data: `lim:${a}` })),
  2,
);

const reminderTimeKeyboard: InlineKeyboard = keyboardGrid(
  QUICK_TIMES.map((t) => ({ text: t, callback_data: `time:${t}` })),
  3,
);

const confirmKeyboard: InlineKeyboard = keyboard([
  { text: "✅ Confirm & build my week", callback_data: "confirm:yes" },
]);

function goalKeyboard(goals: OnboardingCtx["goals"]): InlineKeyboard {
  return keyboard(goals.map((g) => ({ text: g.label, callback_data: `goal:${g.key}` })));
}

// ─── Entry point ────────────────────────────────────────────────────────────

/** The /start reply: disclaimer + consent button. Sets state to awaiting_consent. */
export function startOnboarding(): OnboardingResult {
  return {
    updates: { onboarding_state: STATES.AWAITING_CONSENT, is_active: false },
    nextState: STATES.AWAITING_CONSENT,
    reply:
      "👋 Welcome to your personal training planner.\n\n" +
      "This bot gives general fitness guidance, not medical advice. By continuing " +
      "you confirm you are 18 or older and train at your own risk. Stop and see a " +
      "professional for any pain or injury.\n\nTap below to agree and begin.",
    keyboard: consentKeyboard,
  };
}

// ─── Step handler ───────────────────────────────────────────────────────────

export function handleOnboarding(
  state: string,
  rawInput: string,
  user: User,
  ctx: OnboardingCtx,
): OnboardingResult {
  const input = rawInput.trim();

  switch (state) {
    case STATES.AWAITING_CONSENT: {
      if (input !== "consent:agree") {
        return reject("Tap “I agree (18+)” to continue.", state, consentKeyboard);
      }
      return {
        updates: { consent_at: ISO_NOW_PLACEHOLDER, onboarding_state: STATES.AWAITING_NAME },
        nextState: STATES.AWAITING_NAME,
        reply: "Great. What should I call you? (your first name)",
      };
    }

    case STATES.AWAITING_NAME: {
      const name = input.slice(0, 80);
      if (name.length < 1 || input.startsWith("/")) {
        return reject("Please send your name as a short text message.", state);
      }
      return {
        updates: { name, onboarding_state: STATES.AWAITING_SEX },
        nextState: STATES.AWAITING_SEX,
        reply: `Thanks, ${name}. What's your sex? (used for nothing in the training — goal and limitations drive the plan)`,
        keyboard: sexKeyboard,
      };
    }

    case STATES.AWAITING_SEX: {
      const sex = pick(input, "sex:", SEXES);
      if (!sex) return reject("Please tap one of the options.", state, sexKeyboard);
      return {
        updates: { sex, onboarding_state: STATES.AWAITING_AGE },
        nextState: STATES.AWAITING_AGE,
        reply: "How old are you? (years)",
      };
    }

    case STATES.AWAITING_AGE: {
      const age = toInt(input);
      if (age === null || age < 13 || age > 100) {
        return reject("Please send your age as a number between 13 and 100.", state);
      }
      return {
        updates: { age, onboarding_state: STATES.AWAITING_HEIGHT },
        nextState: STATES.AWAITING_HEIGHT,
        reply: "Your height in centimetres? (e.g. 170)",
      };
    }

    case STATES.AWAITING_HEIGHT: {
      const height = toInt(input);
      if (height === null || height < 100 || height > 250) {
        return reject("Please send your height in cm (100–250).", state);
      }
      return {
        updates: { height_cm: height, onboarding_state: STATES.AWAITING_WEIGHT },
        nextState: STATES.AWAITING_WEIGHT,
        reply: "Your weight in kilograms? (e.g. 65)",
      };
    }

    case STATES.AWAITING_WEIGHT: {
      const weight = toNumber(input);
      if (weight === null || weight < 30 || weight > 300) {
        return reject("Please send your weight in kg (30–300).", state);
      }
      return {
        updates: { weight_kg: weight, onboarding_state: STATES.AWAITING_EXPERIENCE },
        nextState: STATES.AWAITING_EXPERIENCE,
        reply: "How would you describe your training experience?",
        keyboard: experienceKeyboard,
      };
    }

    case STATES.AWAITING_EXPERIENCE: {
      const experience = pick(input, "exp:", EXPERIENCE);
      if (!experience) return reject("Please tap one of the options.", state, experienceKeyboard);
      return {
        updates: { experience, onboarding_state: STATES.AWAITING_GOAL },
        nextState: STATES.AWAITING_GOAL,
        reply: "What's your main goal?",
        keyboard: goalKeyboard(ctx.goals),
      };
    }

    case STATES.AWAITING_GOAL: {
      const goalKeys = ctx.goals.map((g) => g.key);
      const goal = pick(input, "goal:", goalKeys);
      if (!goal) return reject("Please tap one of the goals.", state, goalKeyboard(ctx.goals));
      return {
        updates: { goal, onboarding_state: STATES.AWAITING_DAYS },
        nextState: STATES.AWAITING_DAYS,
        reply: "How many days per week do you want to train?",
        keyboard: daysKeyboard,
      };
    }

    case STATES.AWAITING_DAYS: {
      const days = pick(input, "days:", DAYS.map(String));
      if (!days) return reject("Please tap 3, 4, or 5 days.", state, daysKeyboard);
      return {
        updates: { days_per_week: Number(days), onboarding_state: STATES.AWAITING_LIMITATIONS },
        nextState: STATES.AWAITING_LIMITATIONS,
        reply:
          "Any injuries or areas to avoid? Tap one below, or type them " +
          "(e.g. “neck, knee”). Tap None if you have none.",
        keyboard: limitationsKeyboard,
      };
    }

    case STATES.AWAITING_LIMITATIONS: {
      const { limitations, maxNeck } = parseLimitations(input);
      return {
        updates: {
          limitations,
          max_neck_load: maxNeck,
          onboarding_state: STATES.AWAITING_REMINDER_TIME,
        },
        nextState: STATES.AWAITING_REMINDER_TIME,
        reply:
          "When should I send your daily reminder? Tap a time below, or type one " +
          "as HH:MM in 24-hour format (e.g. 07:30).",
        keyboard: reminderTimeKeyboard,
      };
    }

    case STATES.AWAITING_REMINDER_TIME: {
      const time = parseTime(input);
      if (!time) {
        return reject(
          "Please send a time as HH:MM in 24-hour format (e.g. 07:30 or 18:00), or tap a quick option.",
          state,
          reminderTimeKeyboard,
        );
      }
      const merged = { ...user, reminder_hour: time.hour, reminder_minute: time.minute };
      return {
        updates: {
          reminder_hour: time.hour,
          reminder_minute: time.minute,
          onboarding_state: STATES.AWAITING_CONFIRM,
        },
        nextState: STATES.AWAITING_CONFIRM,
        reply: confirmSummary(merged),
        keyboard: confirmKeyboard,
      };
    }

    case STATES.AWAITING_CONFIRM: {
      if (input !== "confirm:yes") {
        return reject("Tap “Confirm & build my week” to finish.", state, confirmKeyboard);
      }
      return {
        updates: { onboarding_state: STATES.DONE, is_active: true },
        nextState: STATES.DONE,
        reply:
          "🎉 You're all set! Building your first week now — I'll send your daily " +
          `session at ${formatTime(user.reminder_hour, user.reminder_minute)}.`,
        done: true,
      };
    }

    default:
      // Unknown / completed state: nudge to restart.
      return reject("Send /start to set up your plan.", state);
  }
}

// Sentinel the webhook replaces with a real timestamp at write time (the pure
// state machine has no clock).
export const ISO_NOW_PLACEHOLDER = "__now__";

// ─── Helpers ────────────────────────────────────────────────────────────────

function reject(message: string, state: string, kb?: InlineKeyboard): OnboardingResult {
  return { updates: {}, nextState: state, reply: message, keyboard: kb, error: true };
}

function pick(input: string, prefix: string, allowed: string[]): string | null {
  const value = input.startsWith(prefix) ? input.slice(prefix.length) : input.toLowerCase();
  return allowed.includes(value) ? value : null;
}

/** Parse a reminder time from a "time:HH:MM" button or a typed "HH:MM" (24-hour). */
function parseTime(input: string): { hour: number; minute: number } | null {
  const raw = (input.startsWith("time:") ? input.slice(5) : input).trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw);
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

/** Render an hour/minute pair as zero-padded HH:MM, or "—" when unset. */
function formatTime(hour: number | null, minute: number | null): string {
  if (hour === null || minute === null) return "—";
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function toInt(input: string): number | null {
  if (!/^\d+$/.test(input)) return null;
  return Number(input);
}

function toNumber(input: string): number | null {
  if (!/^\d+(\.\d+)?$/.test(input)) return null;
  return Number(input);
}

function parseLimitations(input: string): { limitations: Limitations; maxNeck: number } {
  const raw = input.startsWith("lim:") ? input.slice(4) : input;
  const areas = raw
    .toLowerCase()
    .split(/[,\s]+/)
    .map((s) => s.trim().replace(/\s/g, "_"))
    .filter((s) => s && s !== "none");
  const limitations: Limitations = {};
  for (const a of areas) limitations[a] = true;
  const maxNeck = areas.includes("neck") ? 1 : NO_NECK_RESTRICTION;
  return { limitations, maxNeck };
}

function confirmSummary(u: User): string {
  const areas = Object.keys(u.limitations ?? {}).filter((k) => k !== "exclude_equipment");
  return (
    "Here's your profile:\n" +
    `• Name: ${u.name ?? "—"}\n` +
    `• Sex: ${u.sex ?? "—"}\n` +
    `• Age: ${u.age ?? "—"}\n` +
    `• Height: ${u.height_cm ?? "—"} cm\n` +
    `• Weight: ${u.weight_kg ?? "—"} kg\n` +
    `• Experience: ${u.experience ?? "—"}\n` +
    `• Goal: ${u.goal ?? "—"}\n` +
    `• Days/week: ${u.days_per_week ?? "—"}\n` +
    `• Avoid: ${areas.length ? areas.join(", ") : "none"}\n` +
    `${u.max_neck_load === 1 ? "• Neck-safe movements only\n" : ""}` +
    `• Daily reminder: ${formatTime(u.reminder_hour, u.reminder_minute)} (${u.timezone ?? "Asia/Bangkok"})\n` +
    "\nTap confirm to build your first week."
  );
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
