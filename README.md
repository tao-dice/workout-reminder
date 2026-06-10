# Workout Program Telegram Bot

A multi-user Telegram bot that builds each user a personalized week of training
with the Claude API, then messages them their session every morning and adapts
the next week from their feedback. Each user onboards through a chat flow, and
every plan respects their stated limitations — in particular, a user who flags a
neck issue is **never** served a neck-loading movement.

> **Two generations live in this repo.** The original single-recipient bot
> (v1) is still present: `workout-webhook` and the typed static plan in
> `_shared/program.ts` / `schedule.ts` / `format.ts`. The v4 work documented
> below (`weekly-planner`, `telegram-webhook`, the rewritten `workout-reminder`)
> is the multi-user AI planner described in `workout-update-v4.md`.

## Edge Functions

| Function | Trigger | What it does |
|----------|---------|--------------|
| `weekly-planner` | `pg_cron`, Sunday 18:00 UTC | For each active user: builds next week from their goal/split + safe exercise pool, validates the model's output in code, upserts `planned_sessions`. |
| `telegram-webhook` | Telegram updates (no JWT) | Onboarding state machine, daily-message feedback buttons, `/deleteme`. |
| `workout-reminder` | `pg_cron`, every 15 min | Dispatcher: for each active user, if their chosen reminder time has arrived in their timezone and they haven't been reminded today, sends today's planned session with feedback buttons, logs to `workout_log`, and stamps `last_reminded_on`. |
| `workout-webhook` | Telegram updates (no JWT) | **Legacy v1** single-recipient "reply done" handler. Untouched. |

Shared, unit-tested logic lives in `supabase/functions/_shared/`:
`planner.ts` (pool safety filter, validation, deterministic fallback, scheduling
math), `onboarding.ts` (the chat state machine), `claude.ts` (Messages API call),
`telegram.ts`, `dates.ts`, `types.ts`, `env.ts`.

## How the planner works

1. Load the user, their `goal_templates` row (by `users.goal`), and the
   `split_templates` row named by `config.split_by_days[users.days_per_week]`.
2. Compute next week's `week_start` (next Monday) and `block_week`
   (`(full_weeks_since(anchor_start) % 4) + 1`).
3. **Build the safe pool in code** — `exercise_library` filtered to
   `is_active = true` AND `neck_load <= users.max_neck_load`, minus any equipment
   in `users.limitations.exclude_equipment`. This is the neck-safety guarantee:
   it runs in code, never in the model.
4. Summarise the last ~3 weeks of `workout_log` (completion, last intensity,
   neck flags, top weights).
5. Call the Claude Messages API (model from `PLANNER_MODEL`) with the profile,
   goal config, split, pool, and log summary, forcing **strict JSON** via
   `output_config.format` (structured outputs).
6. **Validate in code** — every chosen exercise must come from the pool (so the
   neck/equipment guarantee holds structurally), slot counts match the split,
   one session per training day, sets/reps within the goal+block ranges. On
   failure, retry once, then fall back to a deterministic pick so a week is
   never missed.
7. Upsert into `planned_sessions` (`onConflict: user_id,week_start,day_of_week`).

The block week cycles 1 → 2 → 3 → 4 → 1 … per user from their `anchor_start`.

## Onboarding & feedback (telegram-webhook)

`/start` runs a state machine stored in `users.onboarding_state`:

> **language** (🇹🇭 ภาษาไทย / 🇬🇧 English, stores `users.lang`) → consent (must tap
> **I agree (18+)**, stores `consent_at`) → name → sex → age → height → weight →
> experience → goal → days/week → injuries/areas to avoid → reminder time →
> confirm → first week generated, `is_active = true`.

- Language is the **first** step; the rest of onboarding, the daily reminder, and
  every ack run in the chosen language (see [Languages](#languages)).
- Inputs are validated and re-asked on bad values.
- Choosing **neck** (button or free text) sets `max_neck_load = 1`.
- **Reminder time** offers quick buttons (06:00 / 07:00 / 08:00 / 18:00 / 20:00)
  and accepts a typed `HH:MM` (24-hour); it's stored as `reminder_hour` /
  `reminder_minute` (local wall-clock in the user's `timezone`, default
  `Asia/Bangkok`). At the end of onboarding, if that time has already passed
  locally today, `last_reminded_on` is set to today so the dispatcher starts
  tomorrow; otherwise it stays null and today's reminder still fires.
- Sex is collected but **never branches the training logic** — goal +
  limitations do.
- The daily message carries an inline keyboard (`Done` / `Hard` / `Just right` /
  `Easy` / `Neck tight`); taps upsert today's `workout_log` row.
- `/deleteme` deletes the user's `workout_log` and `planned_sessions` rows, then
  the `users` row.

## Languages

The bot speaks **Thai (default) and English**, chosen by the user as the first
onboarding step and stored in `users.lang`.

- All user-facing copy lives in `_shared/i18n.ts`: a `{ th, en }` dictionary
  keyed by message-id, resolved with `t(key, lang, params?)`. Lookup falls back
  requested-language → English → the key itself, and interpolates `{tokens}`.
  Nothing user-facing is inlined in `telegram-webhook` or `workout-reminder`.
- The AI planner receives the user's `language` and writes the per-exercise
  `target` / `note` coaching text in it, while **exercise `name`/`pattern` stay
  English** so they keep matching `exercise_library` (the in-code safety filter
  and validation are unaffected).

## Tables (already exist in Supabase — not recreated here)

`users`, `planned_sessions`, `workout_log`, `exercise_library`,
`goal_templates`, `split_templates` were created directly via the SQL Editor and
hold the shapes in `workout-update-v4.md`. The functions reference them as-is.
**Do not add migrations that recreate them** — to put them in version control,
run `supabase db pull` instead.

> The v1 migrations in `supabase/migrations/` create the *original* `workout_log`
> shape (`sent_at`, `day_focus`, `block_week`, `status`). The live `workout_log`
> the v4 functions use has the newer shape (`user_id`, `session_date`,
> `planned_id`, `completed`, `intensity`, `neck_status`, `exercise_feedback`).

## Required configuration

### Edge Function secrets (Vault / function env)

| Variable | Used by | Description |
|----------|---------|-------------|
| `ANTHROPIC_API_KEY` | weekly-planner | Claude API key. |
| `PLANNER_MODEL` | weekly-planner | Model id, e.g. `claude-opus-4-8`. Never hard-coded. |
| `TELEGRAM_BOT_TOKEN` | webhook, reminder | Bot token from @BotFather. |
| `TELEGRAM_WEBHOOK_SECRET` | telegram-webhook | Verifies Telegram via the `X-Telegram-Bot-Api-Secret-Token` header. |

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are injected automatically by
Supabase. Secrets are never committed and never logged; PII (names, metrics) is
never logged.

```bash
supabase secrets set \
  ANTHROPIC_API_KEY='sk-ant-...' \
  PLANNER_MODEL='claude-opus-4-8' \
  TELEGRAM_BOT_TOKEN='123456:abc...' \
  TELEGRAM_WEBHOOK_SECRET="$(openssl rand -hex 16)"
```

## Deploy

```bash
supabase link --project-ref <project-ref>
supabase functions deploy weekly-planner                       # verify_jwt = true (default)
supabase functions deploy workout-reminder                     # verify_jwt = true (default)
supabase functions deploy telegram-webhook --no-verify-jwt     # Telegram sends no JWT
```

Register the Telegram webhook to the new function once:

```bash
curl "https://api.telegram.org/bot<token>/setWebhook?url=https://<project-ref>.supabase.co/functions/v1/telegram-webhook&secret_token=<TELEGRAM_WEBHOOK_SECRET>"
```

### Schedules (pg_cron)

The reminder job runs every 15 minutes (`*/15 * * * *`, job
`workout-reminder-dispatch` — see the `20260609…` migration, which replaces the
old fixed-time `0 1 * * 1-5` weekday job). The Edge Function itself decides, per
user and in each user's timezone, whether to send. Schedule the planner for
Sunday evening UTC if it isn't already (reads the function URL + an invoke key
from Vault, same pattern as the reminder):

```sql
select cron.schedule(
  'weekly-planner-sunday',
  '0 18 * * 0',                       -- Sunday 18:00 UTC
  $$ select net.http_post(
       url := (select decrypted_secret from vault.decrypted_secrets where name = 'weekly_planner_function_url'),
       headers := jsonb_build_object(
         'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'weekly_planner_invoke_key'),
         'Content-Type', 'application/json'),
       body := '{}'::jsonb) $$
);
```

## Verify

```bash
# Build one user's week on demand (the webhook uses this after onboarding):
curl -i -X POST 'https://<project-ref>.supabase.co/functions/v1/weekly-planner' \
  -H "Authorization: Bearer <service-role-key>" \
  -H "Content-Type: application/json" -d '{"user_id": <telegram_user_id>}'
```

- A neck-flagged user (`max_neck_load = 1`) never gets a `neck_load >= 2`
  exercise — guaranteed by the in-code pool filter + validation.
- A fat-loss plan contains no calorie/weight numbers (enforced by the goal
  template's `planner_notes` in the system prompt).
- `/start` → … → confirm runs end-to-end; `/deleteme` removes all of a user's rows.

## Develop

```bash
npm install
npm test          # planner (pool safety, validation, fallback, dates) + onboarding + legacy v1
npm run type-check
```
