-- workout_log: one row per workout reminder sent via Telegram.
-- Additive only — safe to run against the existing project.
create table if not exists public.workout_log (
  id          bigint generated always as identity primary key,
  sent_at     timestamptz not null default now(),
  day_focus   text        not null,
  block_week  int         not null,
  status      text        not null default 'sent'
);

comment on table public.workout_log is 'Audit log of workout reminders sent by the Telegram bot.';
