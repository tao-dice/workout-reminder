-- Schedule the weekday workout reminder via pg_cron + pg_net.
-- The cron job calls the workout-reminder Edge Function over HTTP. The function
-- URL and the invoke key are read from Vault at run time, so no secrets live in
-- this repo. Set those secrets before relying on the schedule (see README):
--   workout_reminder_function_url  -> https://<ref>.supabase.co/functions/v1/workout-reminder
--   workout_reminder_invoke_key    -> a key authorized to invoke the function (anon or service-role)
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- cron.schedule upserts by job name, so re-running this migration is idempotent.
-- 0 1 * * 1-5  =  01:00 UTC  =  08:00 Asia/Bangkok, Monday–Friday.
select cron.schedule(
  'workout-reminder-weekdays',
  '0 1 * * 1-5',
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
