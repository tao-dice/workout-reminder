-- Switch the workout reminder from a single fixed-time weekday job to a
-- dispatcher that runs every 15 minutes. The Edge Function now decides, per
-- user and in each user's own timezone, whether their chosen reminder time has
-- arrived and they haven't already been reminded today (see workout-reminder).
--
-- The old job '0 1 * * 1-5' (08:00 Asia/Bangkok weekdays) is replaced. We drop
-- it by name and create the new '*/15 * * * *' job under a clearer name. As with
-- the original schedule, the function URL and invoke key are read from Vault at
-- run time, so no secrets live in this repo (see README).
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Remove the previous fixed-time job if present (no-op if it never existed).
do $$
begin
  perform cron.unschedule('workout-reminder-weekdays');
exception
  when others then null;
end
$$;

-- cron.schedule upserts by job name, so re-running this migration is idempotent.
-- */15 * * * *  =  every 15 minutes; the function gates each user by local time.
select cron.schedule(
  'workout-reminder-dispatch',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets
            where name = 'workout_reminder_function_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets
                                      where name = 'workout_reminder_invoke_key')
    ),
    body := '{}'::jsonb
  );
  $$
);
