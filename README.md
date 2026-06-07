# Workout Program Telegram Bot

A private, single-recipient Telegram bot that messages you each weekday morning
with that day's workout from a periodized training plan — focus, current 4-week
block intensity, and exercises with sets and reps. Each send is logged to
`workout_log`.

The plan lives in [`workout-program.md`](./workout-program.md) and is transcribed
into a typed structure in [`supabase/functions/_shared/program.ts`](./supabase/functions/_shared/program.ts)
(no markdown is parsed at run time).

## Project structure

- `supabase/functions/_shared/` — typed program data + schedule/block/format logic (unit-tested)
- `supabase/functions/workout-reminder/` — Edge Function that sends the daily message and logs it
- `supabase/functions/workout-webhook/` — Edge Function that marks a session "done" when you reply
- `supabase/migrations/` — `workout_log` table + the `pg_cron` schedule
- `workout-program.md` — human-readable source of truth for the plan

## Schedule

`pg_cron` job `workout-reminder-weekdays`, expression `0 1 * * 1-5`.

> **01:00 UTC = 08:00 Asia/Bangkok (UTC+7), Monday–Friday.** Bangkok has no DST,
> so the offset is fixed year-round. Saturday and Sunday send nothing.

The block week cycles 1 → 2 → 3 → 4 → 1 … counted from `ANCHOR_START_DATE`:

| Week | Style | Reps | Guidance |
|------|-------|------|----------|
| 1 | Volume | 12–15 | Leave 2–3 reps in reserve |
| 2 | Volume+ | 10–12 | Add a set or a little weight |
| 3 | Intensity | 8–10 | Push the last set near failure |
| 4 | Deload | 12–15 | Light (~60%), recover |

## Required configuration

### Edge Function environment variables (secrets)

Set these on the function — never commit them. `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` are injected automatically by Supabase.

| Variable | Used by | Description |
|----------|---------|-------------|
| `TELEGRAM_BOT_TOKEN` | both | Bot token from @BotFather |
| `TELEGRAM_CHAT_ID` | both | Your numeric chat id (the only recipient) |
| `ANCHOR_START_DATE` | reminder | `YYYY-MM-DD` Monday the block cycle starts from (defaults to `2026-06-01`) |
| `TELEGRAM_WEBHOOK_SECRET` | webhook | Shared secret to verify Telegram calls (optional but recommended) |

```bash
supabase secrets set \
  TELEGRAM_BOT_TOKEN='123456:abc...' \
  TELEGRAM_CHAT_ID='987654321' \
  ANCHOR_START_DATE='2026-06-01' \
  TELEGRAM_WEBHOOK_SECRET="$(openssl rand -hex 16)"
```

If a required variable is missing the function fails loudly with a clear error —
it never falls back to a placeholder, and the bot token is never logged.

### Vault secrets (read by the cron job)

The `pg_cron` job reads these from Vault at run time so no secret is stored in
the repo. Set them in the Supabase dashboard (Project → Vault) or via SQL:

```sql
select vault.create_secret(
  'https://<project-ref>.supabase.co/functions/v1/workout-reminder',
  'workout_reminder_function_url'
);
select vault.create_secret(
  '<anon-or-service-role-key>',          -- a key authorized to invoke the function
  'workout_reminder_invoke_key'
);
```

## Deploy

```bash
supabase link --project-ref <project-ref>
supabase db push                              # applies both migrations
supabase functions deploy workout-reminder    # verify_jwt = true (default)
supabase functions deploy workout-webhook --no-verify-jwt   # Telegram sends no JWT
```

> `workout-webhook` must be deployed with `--no-verify-jwt` (or `verify_jwt = false`
> in `config.toml`); it authenticates Telegram via the `X-Telegram-Bot-Api-Secret-Token`
> header instead.

## Test it manually

Send yourself today's message right now (bypasses the schedule):

```bash
curl -i -X POST 'https://<project-ref>.supabase.co/functions/v1/workout-reminder' \
  -H "Authorization: Bearer <anon-or-service-role-key>"
```

A `200 {"ok":true,...}` means the message was sent and a row was written to
`workout_log`. On a weekend you'll get `{"ok":true,"skipped":"weekend"}`.

Confirm the schedule is registered:

```sql
select jobid, jobname, schedule from cron.job;   -- expect 0 1 * * 1-5
select * from public.workout_log order by sent_at desc limit 5;
```

## Reply "done" (optional webhook)

Register the webhook once so replying `done` marks the latest session complete:

```bash
curl "https://api.telegram.org/bot<token>/setWebhook?url=https://<project-ref>.supabase.co/functions/v1/workout-webhook&secret_token=<TELEGRAM_WEBHOOK_SECRET>"
```

## Develop

```bash
npm install
npm test          # unit tests for getTodaysWorkout, block-week math, formatting
npm run type-check
```
# workout-reminder
