// Tiny message catalogue + lookup for the bot's two languages (Thai default,
// English). Every user-facing string the Edge Functions send lives here keyed by
// a stable message-id; `t(key, lang)` resolves it, falling back to English and
// then to the key itself so a missing translation is visible but never throws.
//
// Interpolation: placeholders like {name} in a message are replaced from the
// optional `params` map. Exercise names are deliberately NOT translated — they
// must match exercise_library — so they never appear here.

export type Lang = "th" | "en";

type Entry = { th: string; en: string };

const messages = {
  // ── Onboarding prompts ────────────────────────────────────────────────────
  "onb.langPrompt": {
    th: "เลือกภาษา / Choose your language",
    en: "เลือกภาษา / Choose your language",
  },
  "onb.consent": {
    th:
      "👋 ยินดีต้อนรับสู่ผู้วางแผนการฝึกส่วนตัวของคุณ\n\n" +
      "บอทนี้ให้คำแนะนำการออกกำลังกายทั่วไป ไม่ใช่คำแนะนำทางการแพทย์ " +
      "การใช้งานต่อถือว่าคุณยืนยันว่าอายุ 18 ปีขึ้นไปและฝึกด้วยความเสี่ยงของตัวเอง " +
      "หากมีอาการเจ็บหรือบาดเจ็บ ให้หยุดและปรึกษาผู้เชี่ยวชาญ\n\nกดด้านล่างเพื่อยอมรับและเริ่มต้น",
    en:
      "👋 Welcome to your personal training planner.\n\n" +
      "This bot gives general fitness guidance, not medical advice. By continuing " +
      "you confirm you are 18 or older and train at your own risk. Stop and see a " +
      "professional for any pain or injury.\n\nTap below to agree and begin.",
  },
  "onb.askName": {
    th: "เยี่ยม! ให้เรียกคุณว่าอะไรดี? (ชื่อจริงของคุณ)",
    en: "Great. What should I call you? (your first name)",
  },
  "onb.askSex": {
    th: "ขอบคุณ {name} เพศของคุณคืออะไร? (ไม่ได้ใช้ในการฝึก — เป้าหมายและข้อจำกัดเป็นตัวกำหนดแผน)",
    en:
      "Thanks, {name}. What's your sex? (used for nothing in the training — " +
      "goal and limitations drive the plan)",
  },
  "onb.askAge": {
    th: "คุณอายุเท่าไหร่? (ปี)",
    en: "How old are you? (years)",
  },
  "onb.askHeight": {
    th: "ส่วนสูงของคุณเป็นเซนติเมตร? (เช่น 170)",
    en: "Your height in centimetres? (e.g. 170)",
  },
  "onb.askWeight": {
    th: "น้ำหนักของคุณเป็นกิโลกรัม? (เช่น 65)",
    en: "Your weight in kilograms? (e.g. 65)",
  },
  "onb.askExperience": {
    th: "คุณมีประสบการณ์การฝึกระดับไหน?",
    en: "How would you describe your training experience?",
  },
  "onb.askGoal": {
    th: "เป้าหมายหลักของคุณคืออะไร?",
    en: "What's your main goal?",
  },
  "onb.askDays": {
    th: "คุณต้องการฝึกกี่วันต่อสัปดาห์?",
    en: "How many days per week do you want to train?",
  },
  "onb.askLimitations": {
    th:
      "มีอาการบาดเจ็บหรือบริเวณที่ต้องเลี่ยงไหม? กดเลือกด้านล่าง หรือพิมพ์เอง " +
      "(เช่น “neck, knee”) ถ้าไม่มีให้กด ไม่มี",
    en:
      "Any injuries or areas to avoid? Tap one below, or type them " +
      "(e.g. “neck, knee”). Tap None if you have none.",
  },
  "onb.askReminder": {
    th: "ต้องการให้ส่งการแจ้งเตือนประจำวันเวลาใด? กดเลือกเวลาด้านล่าง หรือพิมพ์เป็น HH:MM แบบ 24 ชั่วโมง (เช่น 07:30)",
    en:
      "When should I send your daily reminder? Tap a time below, or type one " +
      "as HH:MM in 24-hour format (e.g. 07:30).",
  },
  "onb.done": {
    th: "🎉 เรียบร้อย! กำลังสร้างสัปดาห์แรกของคุณ — จะส่งโปรแกรมประจำวันให้เวลา {time}",
    en: "🎉 You're all set! Building your first week now — I'll send your daily session at {time}.",
  },
  "onb.confirmSummary": {
    th:
      "นี่คือโปรไฟล์ของคุณ:\n" +
      "• ชื่อ: {name}\n" +
      "• เพศ: {sex}\n" +
      "• อายุ: {age}\n" +
      "• ส่วนสูง: {height} ซม.\n" +
      "• น้ำหนัก: {weight} กก.\n" +
      "• ประสบการณ์: {experience}\n" +
      "• เป้าหมาย: {goal}\n" +
      "• วัน/สัปดาห์: {days}\n" +
      "• หลีกเลี่ยง: {avoid}\n" +
      "{neck}• แจ้งเตือนประจำวัน: {reminder} ({tz})\n\n" +
      "กดยืนยันเพื่อสร้างสัปดาห์แรกของคุณ",
    en:
      "Here's your profile:\n" +
      "• Name: {name}\n" +
      "• Sex: {sex}\n" +
      "• Age: {age}\n" +
      "• Height: {height} cm\n" +
      "• Weight: {weight} kg\n" +
      "• Experience: {experience}\n" +
      "• Goal: {goal}\n" +
      "• Days/week: {days}\n" +
      "• Avoid: {avoid}\n" +
      "{neck}• Daily reminder: {reminder} ({tz})\n\n" +
      "Tap confirm to build your first week.",
  },
  "onb.confirmNeckSafe": {
    th: "• เฉพาะท่าที่ปลอดภัยต่อคอ",
    en: "• Neck-safe movements only",
  },
  "onb.avoidNone": {
    th: "ไม่มี",
    en: "none",
  },

  // ── Onboarding rejections (bad input) ─────────────────────────────────────
  "err.consent": {
    th: "กด “ฉันยอมรับ (18+)” เพื่อดำเนินการต่อ",
    en: "Tap “I agree (18+)” to continue.",
  },
  "err.name": {
    th: "กรุณาส่งชื่อของคุณเป็นข้อความสั้น ๆ",
    en: "Please send your name as a short text message.",
  },
  "err.pickOption": {
    th: "กรุณากดเลือกหนึ่งตัวเลือก",
    en: "Please tap one of the options.",
  },
  "err.age": {
    th: "กรุณาส่งอายุเป็นตัวเลขระหว่าง 13 ถึง 100",
    en: "Please send your age as a number between 13 and 100.",
  },
  "err.height": {
    th: "กรุณาส่งส่วนสูงเป็นเซนติเมตร (100–250)",
    en: "Please send your height in cm (100–250).",
  },
  "err.weight": {
    th: "กรุณาส่งน้ำหนักเป็นกิโลกรัม (30–300)",
    en: "Please send your weight in kg (30–300).",
  },
  "err.goal": {
    th: "กรุณากดเลือกหนึ่งเป้าหมาย",
    en: "Please tap one of the goals.",
  },
  "err.days": {
    th: "กรุณากดเลือก 3, 4 หรือ 5 วัน",
    en: "Please tap 3, 4, or 5 days.",
  },
  "err.reminder": {
    th: "กรุณาส่งเวลาเป็น HH:MM แบบ 24 ชั่วโมง (เช่น 07:30 หรือ 18:00) หรือกดเลือกตัวเลือกด่วน",
    en: "Please send a time as HH:MM in 24-hour format (e.g. 07:30 or 18:00), or tap a quick option.",
  },
  "err.confirm": {
    th: "กด “ยืนยันและสร้างสัปดาห์ของฉัน” เพื่อเสร็จสิ้น",
    en: "Tap “Confirm & build my week” to finish.",
  },
  "err.restart": {
    th: "ส่ง /start เพื่อตั้งค่าแผนของคุณ",
    en: "Send /start to set up your plan.",
  },

  // ── Buttons & enum labels ─────────────────────────────────────────────────
  "btn.langTh": { th: "🇹🇭 ภาษาไทย", en: "🇹🇭 ภาษาไทย" },
  "btn.langEn": { th: "🇬🇧 English", en: "🇬🇧 English" },
  "btn.consentAgree": { th: "ฉันยอมรับ (18+)", en: "I agree (18+)" },
  "btn.confirm": { th: "✅ ยืนยันและสร้างสัปดาห์ของฉัน", en: "✅ Confirm & build my week" },
  "btn.days": { th: "{d} วัน", en: "{d} days" },

  "value.sex.male": { th: "ชาย", en: "Male" },
  "value.sex.female": { th: "หญิง", en: "Female" },
  "value.sex.other": { th: "อื่น ๆ", en: "Other" },

  "value.exp.beginner": { th: "มือใหม่", en: "Beginner" },
  "value.exp.intermediate": { th: "ปานกลาง", en: "Intermediate" },
  "value.exp.advanced": { th: "ขั้นสูง", en: "Advanced" },

  "value.lim.none": { th: "ไม่มี", en: "None" },
  "value.lim.neck": { th: "คอ", en: "Neck" },
  "value.lim.knee": { th: "เข่า", en: "Knee" },
  "value.lim.lower_back": { th: "หลังส่วนล่าง", en: "Lower back" },
  "value.lim.shoulder": { th: "ไหล่", en: "Shoulder" },
  "value.lim.wrist": { th: "ข้อมือ", en: "Wrist" },

  // ── Webhook (feedback acks, deletion, fallback nudge) ─────────────────────
  "wh.restart": {
    th: "ส่ง /start เพื่อตั้งค่าหรือสร้างแผนใหม่",
    en: "Send /start to set up or rebuild your plan.",
  },
  "wh.feedbackNeck": {
    th: "รับทราบ — จะลดภาระที่คอและลดปริมาณการฝึกในแผนครั้งต่อไป 🩺",
    en: "Noted — I'll ease off neck load and lower the volume in your next plan. 🩺",
  },
  "wh.feedbackLogged": {
    th: "บันทึกแล้ว เยี่ยมมาก 💪",
    en: "Logged. Nice work. 💪",
  },
  "wh.deleted": {
    th: "ลบข้อมูลทั้งหมดของคุณแล้ว ส่ง /start เมื่อใดก็ได้เพื่อเริ่มต้นใหม่",
    en: "All your data has been deleted. Send /start any time to begin again.",
  },

  // ── Daily reminder message + feedback keyboard ────────────────────────────
  "rem.weekOf": {
    th: "สัปดาห์ที่ {n} จาก 4 สัปดาห์ในรอบนี้",
    en: "Week {n} of the 4-week block",
  },
  "rem.tapButton": {
    th: "กดปุ่มด้านล่างหลังจบการฝึก",
    en: "Tap a button below after your session.",
  },
  "fb.done": { th: "✅ เสร็จแล้ว", en: "✅ Done" },
  "fb.hard": { th: "💪 หนัก", en: "💪 Hard" },
  "fb.justRight": { th: "👌 กำลังดี", en: "👌 Just right" },
  "fb.easy": { th: "🪶 ง่าย", en: "🪶 Easy" },
  "fb.neckTight": { th: "🩺 คอตึง", en: "🩺 Neck tight" },
} satisfies Record<string, Entry>;

export type MessageKey = keyof typeof messages;

/** Coerce an arbitrary stored value to a supported language (default English). */
export function toLang(lang: string | null | undefined): Lang {
  return lang === "th" || lang === "en" ? lang : "en";
}

/**
 * Resolve a message in `lang`, interpolating {placeholders} from `params`.
 * Falls back: requested language → English → the key itself (so a missing entry
 * is visible in logs/chat rather than crashing).
 */
export function t(
  key: MessageKey,
  lang?: string | null,
  params?: Record<string, string | number>,
): string {
  const entry = messages[key];
  if (!entry) return key;
  let text = entry[toLang(lang)] ?? entry.en ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.split(`{${k}}`).join(String(v));
    }
  }
  return text;
}
