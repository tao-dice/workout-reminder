// Pure onboarding state machine for telegram-webhook. The webhook owns IO (DB
// writes, Telegram sends); this module owns the flow, validation, and the reply
// text/keyboards for each step. Driven by users.onboarding_state.
//
// Every user-facing string comes from i18n.ts via t(key, lang); nothing is
// inlined here. The user's language is itself the first thing onboarding asks.
//
// Flow: /start -> language -> consent (18+) -> name -> sex -> age -> height ->
//       weight -> experience -> goal -> days_per_week -> limitations ->
//       reminder_time -> confirm -> (generate first week + activate).

import { keyboard, keyboardGrid, type InlineKeyboard } from "./telegram.ts";
import { type MessageKey, t, toLang } from "./i18n.ts";
import type { Limitations, User } from "./types.ts";

export const STATES = {
  AWAITING_LANG: "awaiting_lang",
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

const LANGS = ["th", "en"];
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

// ─── Keyboards (built per language) ─────────────────────────────────────────

// The language picker is shown before a language is chosen, so its labels are
// fixed (each in its own script) rather than localized.
const langKeyboard: InlineKeyboard = keyboard([
  { text: t("btn.langTh", "th"), callback_data: "lang:th" },
  { text: t("btn.langEn", "en"), callback_data: "lang:en" },
]);

function consentKeyboard(lang: string): InlineKeyboard {
  return keyboard([{ text: t("btn.consentAgree", lang), callback_data: "consent:agree" }]);
}

function sexKeyboard(lang: string): InlineKeyboard {
  return keyboardGrid(
    SEXES.map((s) => ({ text: t(`value.sex.${s}` as MessageKey, lang), callback_data: `sex:${s}` })),
    3,
  );
}

function experienceKeyboard(lang: string): InlineKeyboard {
  return keyboard(
    EXPERIENCE.map((e) => ({ text: t(`value.exp.${e}` as MessageKey, lang), callback_data: `exp:${e}` })),
  );
}

function daysKeyboard(lang: string): InlineKeyboard {
  return keyboardGrid(
    DAYS.map((d) => ({ text: t("btn.days", lang, { d }), callback_data: `days:${d}` })),
    3,
  );
}

function limitationsKeyboard(lang: string): InlineKeyboard {
  return keyboardGrid(
    LIMITATION_AREAS.map((a) => ({ text: t(`value.lim.${a}` as MessageKey, lang), callback_data: `lim:${a}` })),
    2,
  );
}

const reminderTimeKeyboard: InlineKeyboard = keyboardGrid(
  QUICK_TIMES.map((time) => ({ text: time, callback_data: `time:${time}` })),
  3,
);

function confirmKeyboard(lang: string): InlineKeyboard {
  return keyboard([{ text: t("btn.confirm", lang), callback_data: "confirm:yes" }]);
}

// Goal labels come from goal_templates (DB-authored), so they're used as-is.
function goalKeyboard(goals: OnboardingCtx["goals"]): InlineKeyboard {
  return keyboard(goals.map((g) => ({ text: g.label, callback_data: `goal:${g.key}` })));
}

// ─── Entry point ────────────────────────────────────────────────────────────

/** The /start reply: pick a language. Sets state to awaiting_lang. */
export function startOnboarding(): OnboardingResult {
  return {
    updates: { onboarding_state: STATES.AWAITING_LANG, is_active: false },
    nextState: STATES.AWAITING_LANG,
    reply: t("onb.langPrompt"),
    keyboard: langKeyboard,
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
  const lang = toLang(user.lang); // language for messages in the *current* step

  switch (state) {
    case STATES.AWAITING_LANG: {
      const chosen = pick(input, "lang:", LANGS);
      if (!chosen) return reject(t("onb.langPrompt"), state, langKeyboard);
      // From here on, speak the chosen language.
      return {
        updates: { lang: chosen, onboarding_state: STATES.AWAITING_CONSENT },
        nextState: STATES.AWAITING_CONSENT,
        reply: t("onb.consent", chosen),
        keyboard: consentKeyboard(chosen),
      };
    }

    case STATES.AWAITING_CONSENT: {
      if (input !== "consent:agree") {
        return reject(t("err.consent", lang), state, consentKeyboard(lang));
      }
      return {
        updates: { consent_at: ISO_NOW_PLACEHOLDER, onboarding_state: STATES.AWAITING_NAME },
        nextState: STATES.AWAITING_NAME,
        reply: t("onb.askName", lang),
      };
    }

    case STATES.AWAITING_NAME: {
      const name = input.slice(0, 80);
      if (name.length < 1 || input.startsWith("/")) {
        return reject(t("err.name", lang), state);
      }
      return {
        updates: { name, onboarding_state: STATES.AWAITING_SEX },
        nextState: STATES.AWAITING_SEX,
        reply: t("onb.askSex", lang, { name }),
        keyboard: sexKeyboard(lang),
      };
    }

    case STATES.AWAITING_SEX: {
      const sex = pick(input, "sex:", SEXES);
      if (!sex) return reject(t("err.pickOption", lang), state, sexKeyboard(lang));
      return {
        updates: { sex, onboarding_state: STATES.AWAITING_AGE },
        nextState: STATES.AWAITING_AGE,
        reply: t("onb.askAge", lang),
      };
    }

    case STATES.AWAITING_AGE: {
      const age = toInt(input);
      if (age === null || age < 13 || age > 100) {
        return reject(t("err.age", lang), state);
      }
      return {
        updates: { age, onboarding_state: STATES.AWAITING_HEIGHT },
        nextState: STATES.AWAITING_HEIGHT,
        reply: t("onb.askHeight", lang),
      };
    }

    case STATES.AWAITING_HEIGHT: {
      const height = toInt(input);
      if (height === null || height < 100 || height > 250) {
        return reject(t("err.height", lang), state);
      }
      return {
        updates: { height_cm: height, onboarding_state: STATES.AWAITING_WEIGHT },
        nextState: STATES.AWAITING_WEIGHT,
        reply: t("onb.askWeight", lang),
      };
    }

    case STATES.AWAITING_WEIGHT: {
      const weight = toNumber(input);
      if (weight === null || weight < 30 || weight > 300) {
        return reject(t("err.weight", lang), state);
      }
      return {
        updates: { weight_kg: weight, onboarding_state: STATES.AWAITING_EXPERIENCE },
        nextState: STATES.AWAITING_EXPERIENCE,
        reply: t("onb.askExperience", lang),
        keyboard: experienceKeyboard(lang),
      };
    }

    case STATES.AWAITING_EXPERIENCE: {
      const experience = pick(input, "exp:", EXPERIENCE);
      if (!experience) return reject(t("err.pickOption", lang), state, experienceKeyboard(lang));
      return {
        updates: { experience, onboarding_state: STATES.AWAITING_GOAL },
        nextState: STATES.AWAITING_GOAL,
        reply: t("onb.askGoal", lang),
        keyboard: goalKeyboard(ctx.goals),
      };
    }

    case STATES.AWAITING_GOAL: {
      const goalKeys = ctx.goals.map((g) => g.key);
      const goal = pick(input, "goal:", goalKeys);
      if (!goal) return reject(t("err.goal", lang), state, goalKeyboard(ctx.goals));
      return {
        updates: { goal, onboarding_state: STATES.AWAITING_DAYS },
        nextState: STATES.AWAITING_DAYS,
        reply: t("onb.askDays", lang),
        keyboard: daysKeyboard(lang),
      };
    }

    case STATES.AWAITING_DAYS: {
      const days = pick(input, "days:", DAYS.map(String));
      if (!days) return reject(t("err.days", lang), state, daysKeyboard(lang));
      return {
        updates: { days_per_week: Number(days), onboarding_state: STATES.AWAITING_LIMITATIONS },
        nextState: STATES.AWAITING_LIMITATIONS,
        reply: t("onb.askLimitations", lang),
        keyboard: limitationsKeyboard(lang),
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
        reply: t("onb.askReminder", lang),
        keyboard: reminderTimeKeyboard,
      };
    }

    case STATES.AWAITING_REMINDER_TIME: {
      const time = parseTime(input);
      if (!time) {
        return reject(t("err.reminder", lang), state, reminderTimeKeyboard);
      }
      const merged = { ...user, reminder_hour: time.hour, reminder_minute: time.minute };
      return {
        updates: {
          reminder_hour: time.hour,
          reminder_minute: time.minute,
          onboarding_state: STATES.AWAITING_CONFIRM,
        },
        nextState: STATES.AWAITING_CONFIRM,
        reply: confirmSummary(merged, lang),
        keyboard: confirmKeyboard(lang),
      };
    }

    case STATES.AWAITING_CONFIRM: {
      if (input !== "confirm:yes") {
        return reject(t("err.confirm", lang), state, confirmKeyboard(lang));
      }
      return {
        updates: { onboarding_state: STATES.DONE, is_active: true },
        nextState: STATES.DONE,
        reply: t("onb.done", lang, { time: formatTime(user.reminder_hour, user.reminder_minute) }),
        done: true,
      };
    }

    default:
      // Unknown / completed state: nudge to restart.
      return reject(t("err.restart", lang), state);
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

/** Translate a stored enum value (sex/limitation area), falling back to the raw value. */
function localizeValue(prefix: string, value: string, lang: string): string {
  const key = `${prefix}.${value}` as MessageKey;
  const translated = t(key, lang);
  return translated === key ? value : translated;
}

function confirmSummary(u: User, lang: string): string {
  const areas = Object.keys(u.limitations ?? {}).filter((k) => k !== "exclude_equipment");
  return t("onb.confirmSummary", lang, {
    name: u.name ?? "—",
    sex: u.sex ? localizeValue("value.sex", u.sex, lang) : "—",
    age: u.age ?? "—",
    height: u.height_cm ?? "—",
    weight: u.weight_kg ?? "—",
    experience: u.experience ? localizeValue("value.exp", u.experience, lang) : "—",
    goal: u.goal ?? "—",
    days: u.days_per_week ?? "—",
    avoid: areas.length
      ? areas.map((a) => localizeValue("value.lim", a, lang)).join(", ")
      : t("onb.avoidNone", lang),
    neck: u.max_neck_load === 1 ? t("onb.confirmNeckSafe", lang) + "\n" : "",
    reminder: formatTime(u.reminder_hour, u.reminder_minute),
    tz: u.timezone ?? "Asia/Bangkok",
  });
}
