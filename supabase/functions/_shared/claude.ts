// Thin Claude Messages API client for the planner. Raw fetch (no SDK) to match
// the codebase's existing style — the Telegram calls are raw fetch too.
//
// Strict JSON is enforced with `output_config.format` (structured outputs), the
// supported replacement for assistant prefills (which 400 on current models).
// The model id comes from PLANNER_MODEL — never hardcoded — and the key from
// ANTHROPIC_API_KEY; both are read from the environment (Vault-injected).

import { requireEnv } from "./env.ts";
import type { PlannerOutput } from "./types.ts";

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";

// JSON Schema for the planner output. Structured outputs disallow numeric/length
// constraints and require additionalProperties:false on every object.
export const PLANNER_OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    sessions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          day_of_week: { type: "integer" },
          focus: { type: "string" },
          exercises: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              properties: {
                name: { type: "string" },
                pattern: { type: "string" },
                sets: { type: "integer" },
                reps: { type: "string" },
                target: { type: "string" },
                note: { type: "string" },
              },
              required: ["name", "pattern", "sets", "reps", "target", "note"],
            },
          },
        },
        required: ["day_of_week", "focus", "exercises"],
      },
    },
  },
  required: ["sessions"],
} as const;

/**
 * Call the planner model and parse its strict-JSON response into PlannerOutput.
 * Throws on transport error, a non-OK response, or unparseable content — the
 * caller (weekly-planner) catches this to retry once, then falls back
 * deterministically so a week is never missed.
 */
export async function callPlanner(args: {
  system: string;
  userContent: string;
  maxTokens?: number;
}): Promise<PlannerOutput> {
  const apiKey = requireEnv("ANTHROPIC_API_KEY");
  const model = requireEnv("PLANNER_MODEL");

  const res = await fetch(ANTHROPIC_URL, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model,
      max_tokens: args.maxTokens ?? 4096,
      system: args.system,
      messages: [{ role: "user", content: args.userContent }],
      output_config: { format: { type: "json_schema", schema: PLANNER_OUTPUT_SCHEMA } },
    }),
  });

  if (!res.ok) {
    // Do not log the body — it could echo prompt content; status is enough.
    throw new Error(`Claude API error: ${res.status}`);
  }

  const data = await res.json();
  const text = (data?.content ?? [])
    .filter((b: { type?: string }) => b.type === "text")
    .map((b: { text?: string }) => b.text ?? "")
    .join("");
  if (!text) throw new Error("Claude API returned no text content");

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Claude API returned non-JSON content");
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as PlannerOutput).sessions)) {
    throw new Error("Claude API JSON missing sessions[]");
  }
  return parsed as PlannerOutput;
}
