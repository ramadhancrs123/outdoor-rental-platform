-- Allow enough time for one bounded initial/reconciliation batch request.
create or replace function app_private.invoke_google_sheets_sync(
  p_mode text default 'process',
  p_limit integer default 50
)
returns bigint
language plpgsql
security definer
set search_path=''
as $$
declare
  v_secret text;
  v_timestamp bigint:=extract(epoch from clock_timestamp())::bigint;
  v_nonce uuid:=gen_random_uuid();
  v_message text;
  v_signature text;
  v_spreadsheet_id text;
  v_enabled boolean;
  v_request_id bigint;
begin
  if p_mode not in ('probe','initial','process','reconcile') then
    raise exception 'Unsupported Google Sheets sync mode';
  end if;

  select c.spreadsheet_id,c.enabled into v_spreadsheet_id,v_enabled
  from app_private.spreadsheet_integration_config c
  where c.integration_key='akasha_google_sheets';
  if v_spreadsheet_id is null then raise exception 'Google Sheets integration config is missing'; end if;
  if not v_enabled and p_mode<>'probe' then raise exception 'Google Sheets integration is disabled'; end if;

  select s.decrypted_secret into v_secret
  from vault.decrypted_secrets s
  where s.name='google_sheets_sync_hmac_secret' limit 1;
  if v_secret is null or length(v_secret)<32 then raise exception 'Google Sheets worker HMAC secret is missing'; end if;

  v_message:=v_timestamp::text || E'\n' || v_nonce::text || E'\nPOST:/functions/v1/google-sheets-sync-worker';
  v_signature:=encode(extensions.hmac(v_message,v_secret,'sha256'),'hex');

  select net.http_post(
    url:='https://nbirkybutpvtrqifaxlt.supabase.co/functions/v1/google-sheets-sync-worker',
    body:=jsonb_build_object('mode',p_mode,'limit',least(greatest(coalesce(p_limit,50),1),100)),
    headers:=jsonb_build_object(
      'Content-Type','application/json',
      'x-sheets-timestamp',v_timestamp::text,
      'x-sheets-nonce',v_nonce::text,
      'x-sheets-signature','sha256='||v_signature
    ),
    timeout_milliseconds:=case when p_mode in ('initial','reconcile') then 120000 else 30000 end
  ) into v_request_id;
  return v_request_id;
end;
$$;
