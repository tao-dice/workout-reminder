-- The "due now" decision for the workout reminder, evaluated entirely in SQL and
-- in each user's OWN timezone — never against bare UTC. The */15 dispatcher
-- (workout-reminder Edge Function) calls this and only sends to the rows it
-- returns, so the time comparison can no longer drift to the server's UTC clock.
--
-- A user is due when, in their timezone (default 'Asia/Bangkok' when null):
--   1. is_active = true and a reminder time is configured;
--   2. local wall-clock time has reached the chosen reminder time;
--   3. they haven't already been reminded on the local date today;
--   4. a planned_sessions row exists for the local week's Monday (week_start) and
--      today's ISO weekday (1=Mon … 7=Sun), both computed in the user's timezone.
--
-- Returns jsonb rows so it stays correct regardless of the underlying column
-- types of users / planned_sessions (whose DDL is managed outside this repo).
-- local_date is the user's local YYYY-MM-DD; the dispatcher stamps it back onto
-- last_reminded_on and uses it as the workout_log session_date after sending.
create or replace function public.due_workout_reminders()
returns setof jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'telegram_user_id', u.telegram_user_id,
    'chat_id',          u.chat_id,
    'lang',             u.lang,
    'planned_id',       ps.id,
    'block_week',       ps.block_week,
    'focus',            ps.focus,
    'exercises',        ps.exercises,
    'local_date',       (now() at time zone coalesce(u.timezone, 'Asia/Bangkok'))::date
  )
  from public.users u
  join public.planned_sessions ps
    on ps.user_id = u.telegram_user_id
   and ps.week_start =
         date_trunc('week', (now() at time zone coalesce(u.timezone, 'Asia/Bangkok')))::date
   and ps.day_of_week =
         extract(isodow from (now() at time zone coalesce(u.timezone, 'Asia/Bangkok')))::int
  where u.is_active = true
    and u.reminder_hour is not null
    and u.reminder_minute is not null
    and (now() at time zone coalesce(u.timezone, 'Asia/Bangkok'))::time
          >= make_time(u.reminder_hour, u.reminder_minute, 0)
    and (
      u.last_reminded_on is null
      or u.last_reminded_on < (now() at time zone coalesce(u.timezone, 'Asia/Bangkok'))::date
    );
$$;

comment on function public.due_workout_reminders() is
  'Users whose daily workout reminder is due now, decided in each user''s timezone (never UTC).';

-- The dispatcher authenticates with the service role; let it call the function.
grant execute on function public.due_workout_reminders() to service_role;
