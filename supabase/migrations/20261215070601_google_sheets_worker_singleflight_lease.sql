-- Single-flight lease prevents overlapping minute-based cron workers from
-- concurrently updating the same source row in Google Sheets.
create table if not exists app_private.spreadsheet_sync_worker_lease (
  lease_key text primary key check (lease_key='akasha_google_sheets'),
  owner_id uuid not null,
  lease_expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);

alter table app_private.spreadsheet_sync_worker_lease enable row level security;
revoke all on app_private.spreadsheet_sync_worker_lease from public,anon,authenticated,service_role;

create or replace function app_private.acquire_google_sheets_worker_lease(
  p_owner_id uuid,
  p_lease_seconds integer default 600
)
returns boolean
language plpgsql
security definer
set search_path=''
as $$
declare v_acquired boolean:=false;
begin
  if p_owner_id is null then return false; end if;
  insert into app_private.spreadsheet_sync_worker_lease
    (lease_key,owner_id,lease_expires_at,updated_at)
  values
    ('akasha_google_sheets',p_owner_id,now()+make_interval(secs=>least(greatest(coalesce(p_lease_seconds,600),60),900)),now())
  on conflict (lease_key) do update
    set owner_id=excluded.owner_id,
        lease_expires_at=excluded.lease_expires_at,
        updated_at=now()
    where app_private.spreadsheet_sync_worker_lease.lease_expires_at < now()
       or app_private.spreadsheet_sync_worker_lease.owner_id=excluded.owner_id
  returning true into v_acquired;
  return coalesce(v_acquired,false);
end;
$$;

create or replace function app_private.release_google_sheets_worker_lease(p_owner_id uuid)
returns boolean
language plpgsql
security definer
set search_path=''
as $$
begin
  delete from app_private.spreadsheet_sync_worker_lease
  where lease_key='akasha_google_sheets' and owner_id=p_owner_id;
  return found;
end;
$$;

revoke all on function app_private.acquire_google_sheets_worker_lease(uuid,integer) from public,anon,authenticated,service_role;
revoke all on function app_private.release_google_sheets_worker_lease(uuid) from public,anon,authenticated,service_role;

create or replace function public.google_sheets_worker_command(
  p_command text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_result jsonb;
  v_count integer;
  v_run_id bigint;
  v_row integer;
  v_ok boolean;
begin
  p_payload:=coalesce(p_payload,'{}'::jsonb);
  case p_command
    when 'verify' then
      v_ok:=app_private.verify_google_sheets_sync_request(
        nullif(p_payload->>'timestamp','')::bigint,
        nullif(p_payload->>'nonce','')::uuid,
        p_payload->>'signature'
      );
      return to_jsonb(coalesce(v_ok,false));
    when 'config' then
      select jsonb_build_object(
        'spreadsheet_id',c.spreadsheet_id,
        'enabled',c.enabled,
        'last_initial_sync_at',c.last_initial_sync_at
      ) into v_result
      from app_private.spreadsheet_integration_config c
      where c.integration_key='akasha_google_sheets';
      return v_result;
    when 'acquire_lease' then
      v_ok:=app_private.acquire_google_sheets_worker_lease(
        (p_payload->>'owner_id')::uuid,
        coalesce((p_payload->>'lease_seconds')::integer,600)
      );
      return jsonb_build_object('acquired',coalesce(v_ok,false));
    when 'release_lease' then
      v_ok:=app_private.release_google_sheets_worker_lease(
        (p_payload->>'owner_id')::uuid
      );
      return jsonb_build_object('released',coalesce(v_ok,false));
    when 'seed_initial' then
      v_count:=app_private.seed_spreadsheet_initial_sync();
      return jsonb_build_object('seeded',v_count);
    when 'seed_reconcile' then
      v_count:=app_private.seed_spreadsheet_sync(true);
      return jsonb_build_object('seeded',v_count);
    when 'start_run' then
      v_run_id:=app_private.start_spreadsheet_sync_run(
        coalesce(p_payload->>'run_type','incremental')
      );
      return jsonb_build_object('run_id',v_run_id);
    when 'claim' then
      select coalesce(jsonb_agg(to_jsonb(claimed) order by claimed.delivery_id),'[]'::jsonb)
      into v_result
      from app_private.claim_spreadsheet_sync_batch(
        least(greatest(coalesce(nullif(p_payload->>'limit','')::integer,50),1),100)
      ) claimed;
      return v_result;
    when 'row_lookup' then
      select jsonb_build_object('sheet_row',r.sheet_row)
      into v_result
      from app_private.spreadsheet_row_registry r
      where r.usaha_id=(p_payload->>'usaha_id')::uuid
        and r.dataset=p_payload->>'dataset'
        and r.source_table=p_payload->>'source_table'
        and r.source_id=(p_payload->>'source_id')::uuid;
      return v_result;
    when 'row_allocate' then
      v_row:=app_private.allocate_spreadsheet_sync_row(
        (p_payload->>'usaha_id')::uuid,
        p_payload->>'dataset',
        p_payload->>'source_table',
        (p_payload->>'source_id')::uuid
      );
      return jsonb_build_object('sheet_row',v_row);
    when 'finish_delivery' then
      v_ok:=app_private.finish_spreadsheet_sync_delivery(
        (p_payload->>'delivery_id')::bigint,
        coalesce((p_payload->>'success')::boolean,false),
        p_payload->>'error'
      );
      return jsonb_build_object('ok',coalesce(v_ok,false));
    when 'queue_stats' then
      select count(*)::integer into v_count
      from app_private.spreadsheet_sync_queue
      where status in ('pending','processing','failed');
      return jsonb_build_object('remaining',v_count);
    when 'finish_run' then
      update app_private.spreadsheet_sync_run
      set status=p_payload->>'status',
          completed_at=now(),
          claimed_count=coalesce((p_payload->>'claimed')::integer,0),
          delivered_count=coalesce((p_payload->>'delivered')::integer,0),
          failed_count=coalesce((p_payload->>'failed')::integer,0),
          details=coalesce(p_payload->'details','{}'::jsonb)
      where run_id=(p_payload->>'run_id')::bigint;
      return jsonb_build_object('ok',found);
    when 'mark_initial_complete' then
      update app_private.spreadsheet_integration_config
      set last_initial_sync_at=coalesce(last_initial_sync_at,now()),updated_at=now()
      where integration_key='akasha_google_sheets';
      return jsonb_build_object('ok',found);
    when 'mark_reconcile_complete' then
      update app_private.spreadsheet_integration_config
      set last_reconciled_at=now(),updated_at=now()
      where integration_key='akasha_google_sheets';
      return jsonb_build_object('ok',found);
    else
      raise exception 'Unsupported Google Sheets worker command';
  end case;
end;
$$;

revoke all on function public.google_sheets_worker_command(text,jsonb) from public,anon,authenticated;
grant execute on function public.google_sheets_worker_command(text,jsonb) to service_role;

-- When the integration is paused, the scheduled tick is a quiet no-op instead
-- of creating a failing cron run every minute.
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
  if v_spreadsheet_id is null or not coalesce(v_enabled,false) then
    return null;
  end if;

  select s.decrypted_secret into v_secret
  from vault.decrypted_secrets s
  where s.name='google_sheets_sync_hmac_secret' limit 1;
  if v_secret is null or length(v_secret)<32 then
    raise exception 'Google Sheets worker HMAC secret is missing';
  end if;

  v_message:=v_timestamp::text || E'\n' || v_nonce::text ||
    E'\nPOST:/functions/v1/google-sheets-sync-worker';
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
revoke all on function app_private.invoke_google_sheets_sync(text,integer) from public,anon,authenticated;
grant execute on function app_private.invoke_google_sheets_sync(text,integer) to service_role;
