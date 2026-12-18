-- Continuous incremental delivery every minute.
-- pg_net carries only a timestamped HMAC signature; the Vault master key is never queued.
do $$
declare
  v_job_id bigint;
begin
  select jobid into v_job_id
  from cron.job
  where jobname='google-sheets-sync-worker'
  limit 1;
  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;

  perform cron.schedule(
    'google-sheets-sync-worker',
    '* * * * *',
    $job$select app_private.invoke_google_sheets_sync('process',50);$job$
  );

  select jobid into v_job_id
  from cron.job
  where jobname='google-sheets-sync-nonce-cleanup'
  limit 1;
  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;

  perform cron.schedule(
    'google-sheets-sync-nonce-cleanup',
    '15 18 * * *',
    $job$delete from app_private.spreadsheet_sync_request_nonce where created_at < now()-interval '2 days';$job$
  );
end;
$$;
