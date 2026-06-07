# Agent prompt — build a private Telegram workout-reminder bot

Copy everything below the line into Claude Code (run it from the repo that holds
`workout-program.md`).

---

## Task
Build a private Telegram bot that messages me each weekday morning with that
day's workout from my training plan. It's for me only — a single recipient.
Build it on my existing Supabase project using `pg_cron` for scheduling.

## Goal
Every weekday at 08:00 Asia/Bangkok (= 01:00 UTC) send me a Telegram message
with: the day's focus, the current 4-week-block intensity, and the exercises
with sets and reps. Log each send to a table so I can later track completed
sessions.

## Stack & constraints
- Supabase: Postgres, `pg_cron`, `pg_net`, Edge Functions, Vault.
- TypeScript for the Edge Function.
- Telegram Bot API (`sendMessage`).
- The bot token and my chat id live in Supabase Vault / function env vars —
  NEVER in the repo, NEVER hard-coded, NEVER logged.
- All message text in English.

## Source of truth for the program
The full plan is in `workout-program.md` at the repo root. Transcribe it into a
typed structure — do not parse markdown at runtime:

```ts
type Exercise = { name: string; sets: number; reps: string; note?: string };
type DayPlan  = { focus: string; exercises: Exercise[]; note?: string };
```

Weekday → focus:
- Mon: Upper push
- Tue: Lower / glutes
- Wed: Cardio + core
- Thu: Upper pull
- Fri: Glutes + cardio finisher
- Sat / Sun: rest (no message)

4-week block intensity (compute the block week from an `anchorStartDate` I set in
config):
- Week 1 — Volume, 12–15 reps, leave 2–3 in reserve
- Week 2 — Volume+, 10–12, add a set or a little weight
- Week 3 — Intensity, 8–10, last set near failure
- Week 4 — Deload, ~60%, recover

## Functional requirements
1. `getTodaysWorkout(date: Date)` → focus + block-week label + exercises for that
   weekday; returns `null` on weekends.
2. Block week = `(fullWeeksSince(anchorStartDate) % 4) + 1`.
3. `formatMessage(plan, blockWeek)` → concise, mobile-friendly Telegram text that
   includes the block-week rep guidance; keep it under ~25 lines.
4. Edge Function `workout-reminder` that builds the message, calls Telegram
   `sendMessage` using token + chat id from env, and on success inserts a row
   into `workout_log`.
5. Migration creating `workout_log (id, sent_at timestamptz default now(),
   day_focus text, block_week int, status text default 'sent')`.
6. A `pg_cron` job scheduled `0 1 * * 1-5` that invokes the Edge Function via
   `pg_net`. (If calling Telegram directly from SQL is meaningfully simpler,
   your call — just document which approach you chose and why.)
7. Stretch goal, only if quick: a webhook handler so I can reply "done" and it
   updates the latest log row's status.

## Security / guardrails
- Read the token and chat id from `Deno.env` / Vault only. If either is missing,
  fail loudly with a clear error — never fall back to placeholders.
- Add `.env*` and any secret files to `.gitignore`; verify nothing secret is
  staged before any commit.
- Migrations may only add objects — no destructive DB commands.
- Stop and ask me before pushing to the remote, opening a PR, or doing anything
  that needs my Supabase service-role key.

## Git workflow
- Branch off `develop`: `feature/telegram-workout-reminder`.
- Small, logical conventional commits.
- Finish by opening a draft PR into `develop` — but ask me before you push.

## Deliverables
- The migration SQL.
- The Edge Function (TypeScript).
- The typed program data + schedule/block logic, with unit tests for
  `getTodaysWorkout` and the block-week math.
- A short README section: required env vars, how to set the Vault secrets, how to
  invoke the function manually to test, and the cron expression with the
  UTC ↔ Bangkok note.

## How to verify before finishing
- Unit tests pass.
- Invoke the function manually once and confirm a real message lands in my
  Telegram.
- `select jobid, jobname, schedule from cron.job;` shows the job at `0 1 * * 1-5`.

## Out of scope
- No public bot commands, no multi-user support, no UI. One recipient (me).
