import { describe, expect, it } from "vitest";
import { t, toLang } from "./i18n.ts";
import { formatPlannedSession } from "./planner.ts";

describe("toLang", () => {
  it("passes through supported languages", () => {
    expect(toLang("th")).toBe("th");
    expect(toLang("en")).toBe("en");
  });

  it("defaults unknown/empty values to English", () => {
    expect(toLang(null)).toBe("en");
    expect(toLang(undefined)).toBe("en");
    expect(toLang("fr")).toBe("en");
  });
});

describe("t", () => {
  it("returns the requested language", () => {
    expect(t("fb.done", "th")).toBe("✅ เสร็จแล้ว");
    expect(t("fb.done", "en")).toBe("✅ Done");
  });

  it("falls back to English for an unsupported language", () => {
    expect(t("fb.done", "fr")).toBe("✅ Done");
    expect(t("fb.done", null)).toBe("✅ Done");
  });

  it("interpolates {placeholders}", () => {
    expect(t("rem.weekOf", "en", { n: 3 })).toBe("Week 3 of the 4-week block");
    expect(t("btn.days", "en", { d: 4 })).toBe("4 days");
    expect(t("btn.days", "th", { d: 4 })).toBe("4 วัน");
  });

  it("returns the key itself for an unknown message id", () => {
    // @ts-expect-error — intentionally unknown key to exercise the fallback.
    expect(t("does.not.exist", "en")).toBe("does.not.exist");
  });
});

describe("formatPlannedSession localization", () => {
  const exercises = [
    { name: "Hip thrust", pattern: "hip_extension", sets: 3, reps: "12", target: "12 reps, 2 RIR" },
  ];

  it("frames the session in Thai while keeping the exercise name in English", () => {
    const text = formatPlannedSession("Lower", 2, exercises, "th");
    expect(text).toContain("สัปดาห์ที่ 2");
    expect(text).toContain("กดปุ่ม");
    expect(text).toContain("Hip thrust"); // names stay English to match the library
  });

  it("defaults to English when no language is given", () => {
    const text = formatPlannedSession("Lower", 2, exercises);
    expect(text).toContain("Week 2 of the 4-week block");
  });
});
