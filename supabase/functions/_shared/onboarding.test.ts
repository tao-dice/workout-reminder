import { describe, expect, it } from "vitest";
import {
  handleOnboarding,
  ISO_NOW_PLACEHOLDER,
  type OnboardingCtx,
  startOnboarding,
  STATES,
} from "./onboarding.ts";
import type { User } from "./types.ts";

const ctx: OnboardingCtx = {
  goals: [
    { key: "recomp", label: "Build muscle / recomp" },
    { key: "fat_loss", label: "Fat loss" },
  ],
};

const blankUser: User = {
  telegram_user_id: 1,
  chat_id: 1,
  name: null,
  sex: null,
  age: null,
  height_cm: null,
  weight_kg: null,
  experience: null,
  goal: null,
  days_per_week: null,
  limitations: null,
  max_neck_load: null,
  anchor_start: null,
  onboarding_state: STATES.AWAITING_CONSENT,
  preferred_hour_utc: null,
  lang: "en",
  reminder_hour: null,
  reminder_minute: null,
  timezone: "Asia/Bangkok",
  last_reminded_on: null,
  is_active: false,
  consent_at: null,
};

describe("startOnboarding", () => {
  it("opens at the language step", () => {
    const r = startOnboarding();
    expect(r.nextState).toBe(STATES.AWAITING_LANG);
    expect(r.updates.is_active).toBe(false);
    expect(r.keyboard).toBeDefined();
    // The prompt is bilingual so either-language users understand it.
    expect(r.reply).toContain("ภาษา");
    expect(r.reply.toLowerCase()).toContain("language");
  });
});

describe("language selection", () => {
  it("rejects anything but a language button and stays put", () => {
    const r = handleOnboarding(STATES.AWAITING_LANG, "hello", blankUser, ctx);
    expect(r.error).toBe(true);
    expect(r.nextState).toBe(STATES.AWAITING_LANG);
  });

  it("stores English and moves to consent in English", () => {
    const r = handleOnboarding(STATES.AWAITING_LANG, "lang:en", blankUser, ctx);
    expect(r.updates.lang).toBe("en");
    expect(r.nextState).toBe(STATES.AWAITING_CONSENT);
    expect(r.reply.toLowerCase()).toContain("18");
  });

  it("stores Thai and moves to consent in Thai", () => {
    const r = handleOnboarding(STATES.AWAITING_LANG, "lang:th", blankUser, ctx);
    expect(r.updates.lang).toBe("th");
    expect(r.nextState).toBe(STATES.AWAITING_CONSENT);
    expect(r.reply).toContain("18");
    expect(r.reply).toContain("บอท"); // rendered in Thai
  });
});

describe("consent gate", () => {
  it("rejects anything but the agree button", () => {
    const r = handleOnboarding(STATES.AWAITING_CONSENT, "hello", blankUser, ctx);
    expect(r.error).toBe(true);
    expect(r.nextState).toBe(STATES.AWAITING_CONSENT);
  });

  it("advances on agree and stamps consent", () => {
    const r = handleOnboarding(STATES.AWAITING_CONSENT, "consent:agree", blankUser, ctx);
    expect(r.error).toBeUndefined();
    expect(r.nextState).toBe(STATES.AWAITING_NAME);
    expect(r.updates.consent_at).toBe(ISO_NOW_PLACEHOLDER);
  });
});

describe("validation", () => {
  it("rejects an out-of-range age and keeps the state", () => {
    const r = handleOnboarding(STATES.AWAITING_AGE, "200", blankUser, ctx);
    expect(r.error).toBe(true);
    expect(r.nextState).toBe(STATES.AWAITING_AGE);
  });

  it("accepts a valid age", () => {
    const r = handleOnboarding(STATES.AWAITING_AGE, "30", blankUser, ctx);
    expect(r.updates.age).toBe(30);
    expect(r.nextState).toBe(STATES.AWAITING_HEIGHT);
  });

  it("rejects a goal that isn't offered", () => {
    const r = handleOnboarding(STATES.AWAITING_GOAL, "goal:powerlifting", blankUser, ctx);
    expect(r.error).toBe(true);
  });

  it("accepts an offered goal", () => {
    const r = handleOnboarding(STATES.AWAITING_GOAL, "goal:fat_loss", blankUser, ctx);
    expect(r.updates.goal).toBe("fat_loss");
    expect(r.nextState).toBe(STATES.AWAITING_DAYS);
  });
});

describe("limitations -> neck safety", () => {
  it("sets max_neck_load = 1 when neck is flagged", () => {
    const r = handleOnboarding(STATES.AWAITING_LIMITATIONS, "lim:neck", blankUser, ctx);
    expect(r.updates.max_neck_load).toBe(1);
    expect(r.updates.limitations).toEqual({ neck: true });
    expect(r.nextState).toBe(STATES.AWAITING_REMINDER_TIME);
  });

  it("parses free-text limitations and flags neck within them", () => {
    const r = handleOnboarding(STATES.AWAITING_LIMITATIONS, "neck, knee", blankUser, ctx);
    expect(r.updates.max_neck_load).toBe(1);
    expect(r.updates.limitations).toEqual({ neck: true, knee: true });
  });

  it("leaves the neck ceiling unrestricted for None", () => {
    const r = handleOnboarding(STATES.AWAITING_LIMITATIONS, "lim:none", blankUser, ctx);
    expect(r.updates.max_neck_load).toBeGreaterThan(1);
    expect(r.updates.limitations).toEqual({});
  });

  it("advances to the reminder-time step after limitations", () => {
    const r = handleOnboarding(STATES.AWAITING_LIMITATIONS, "lim:none", blankUser, ctx);
    expect(r.nextState).toBe(STATES.AWAITING_REMINDER_TIME);
    expect(r.keyboard).toBeDefined();
  });
});

describe("reminder time", () => {
  it("accepts a quick-button time and stores hour/minute", () => {
    const r = handleOnboarding(STATES.AWAITING_REMINDER_TIME, "time:07:00", blankUser, ctx);
    expect(r.error).toBeUndefined();
    expect(r.updates.reminder_hour).toBe(7);
    expect(r.updates.reminder_minute).toBe(0);
    expect(r.nextState).toBe(STATES.AWAITING_CONFIRM);
  });

  it("accepts a custom typed HH:MM", () => {
    const r = handleOnboarding(STATES.AWAITING_REMINDER_TIME, "07:30", blankUser, ctx);
    expect(r.updates.reminder_hour).toBe(7);
    expect(r.updates.reminder_minute).toBe(30);
    expect(r.nextState).toBe(STATES.AWAITING_CONFIRM);
  });

  it("rejects an out-of-range time and keeps the state", () => {
    const r = handleOnboarding(STATES.AWAITING_REMINDER_TIME, "25:00", blankUser, ctx);
    expect(r.error).toBe(true);
    expect(r.nextState).toBe(STATES.AWAITING_REMINDER_TIME);
  });

  it("rejects a malformed time", () => {
    const r = handleOnboarding(STATES.AWAITING_REMINDER_TIME, "7pm", blankUser, ctx);
    expect(r.error).toBe(true);
  });

  it("shows the chosen time in the confirm summary", () => {
    const r = handleOnboarding(STATES.AWAITING_REMINDER_TIME, "time:18:00", blankUser, ctx);
    expect(r.reply).toContain("18:00");
  });
});

describe("confirm", () => {
  it("activates the user and signals plan generation", () => {
    const r = handleOnboarding(STATES.AWAITING_CONFIRM, "confirm:yes", blankUser, ctx);
    expect(r.done).toBe(true);
    expect(r.updates.is_active).toBe(true);
    expect(r.updates.onboarding_state).toBe(STATES.DONE);
  });
});

describe("full happy path", () => {
  it("walks consent -> done", () => {
    let user = { ...blankUser };
    const steps: [string, string][] = [
      [STATES.AWAITING_LANG, "lang:en"],
      [STATES.AWAITING_CONSENT, "consent:agree"],
      [STATES.AWAITING_NAME, "Alex"],
      [STATES.AWAITING_SEX, "sex:female"],
      [STATES.AWAITING_AGE, "29"],
      [STATES.AWAITING_HEIGHT, "170"],
      [STATES.AWAITING_WEIGHT, "63"],
      [STATES.AWAITING_EXPERIENCE, "exp:intermediate"],
      [STATES.AWAITING_GOAL, "goal:recomp"],
      [STATES.AWAITING_DAYS, "days:4"],
      [STATES.AWAITING_LIMITATIONS, "lim:none"],
      [STATES.AWAITING_REMINDER_TIME, "time:08:00"],
      [STATES.AWAITING_CONFIRM, "confirm:yes"],
    ];
    let last;
    for (const [state, input] of steps) {
      last = handleOnboarding(state, input, user, ctx);
      expect(last.error).toBeUndefined();
      user = { ...user, ...last.updates };
    }
    expect(last!.done).toBe(true);
    expect(user.days_per_week).toBe(4);
    expect(user.reminder_hour).toBe(8);
    expect(user.reminder_minute).toBe(0);
    expect(user.is_active).toBe(true);
  });
});
