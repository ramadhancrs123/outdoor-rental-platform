-- Repair queue coalescing under concurrent updates and recover stale workers safely.
drop index if exists app_private.spreadsheet_sync_queue_pending_entity_uq;
create unique index spreadsheet_sync_queue_pending_entity_uq
  on app_private.spreadsheet_sync_queue(usaha_id,dataset,source_table,source_id)
  where status='pending';

create or replace function app_private.enqueue_spreadsheet_sync()
returns trigger language plpgsql security definer set search_path=''
as $$
declare
  v_row jsonb;
  v_id uuid;
  v_tenant uuid;
  v_operation text;
  v_dataset text:=tg_argv[0];
  v_pk text:=tg_argv[1];
begin
  if tg_op='DELETE' then v_row:=to_jsonb(old); v_operation:='delete';
  else v_row:=to_jsonb(new); v_operation:='upsert'; end if;
  v_id:=(v_row->>v_pk)::uuid;
  v_tenant:=(v_row->>'usaha_id')::uuid;
  if v_id is null or v_tenant is null then return null; end if;

  insert into app_private.spreadsheet_sync_queue
    (usaha_id,dataset,source_table,source_id,operation,source_version,status,next_attempt_at)
  values
    (v_tenant,v_dataset,tg_table_name,v_id,v_operation,clock_timestamp(),'pending',now())
  on conflict (usaha_id,dataset,source_table,source_id)
    where status='pending'
  do update set
    operation=excluded.operation,
    source_version=excluded.source_version,
    next_attempt_at=now(),
    last_error=null,
    updated_at=now();
  return null;
end;
$$;
revoke all on function app_private.enqueue_spreadsheet_sync() from public,anon,authenticated;

create or replace function app_private.claim_spreadsheet_sync_batch(p_limit integer default 25)
returns table (
  delivery_id bigint,usaha_id uuid,dataset text,source_table text,source_id uuid,
  operation text,source_version timestamptz,attempt_count integer
)
language plpgsql security definer set search_path=''
as $$
begin
  update app_private.spreadsheet_sync_queue q
  set status='failed',locked_at=null,next_attempt_at=now(),
      last_error='Recovered stale processing lock',updated_at=now()
  where q.status='processing'
    and q.locked_at < now()-interval '5 minutes';

  return query
  with candidate as (
    select q.delivery_id
    from app_private.spreadsheet_sync_queue q
    where q.status in ('pending','failed') and q.next_attempt_at<=now()
    order by q.delivery_id
    for update skip locked
    limit least(greatest(coalesce(p_limit,25),1),100)
  )
  update app_private.spreadsheet_sync_queue q
  set status='processing',attempt_count=q.attempt_count+1,
      locked_at=now(),updated_at=now()
  from candidate c
  where q.delivery_id=c.delivery_id
  returning q.delivery_id,q.usaha_id,q.dataset,q.source_table,q.source_id,
    q.operation,q.source_version,q.attempt_count;
end;
$$;
revoke all on function app_private.claim_spreadsheet_sync_batch(integer) from public,anon,authenticated;
grant execute on function app_private.claim_spreadsheet_sync_batch(integer) to service_role;

create or replace function app_private.seed_spreadsheet_sync(p_force boolean default false)
returns integer
language plpgsql security definer set search_path=''
as $$
declare
  v_tenant uuid;
  v_inserted integer;
begin
  select u.usaha_id into v_tenant
  from public.usaha u where u.slug='akasha-outdoor' limit 1;
  if v_tenant is null then raise exception 'Akasha Outdoor tenant was not found'; end if;

  if p_force and exists (
    select 1 from app_private.spreadsheet_sync_queue
    where status in ('pending','processing','failed')
  ) then
    raise exception 'Cannot start reconciliation while queue has pending deliveries';
  end if;

  with source_rows as (
    select v_tenant as usaha_id,'RENTALS'::text as dataset,'penyewaan'::text as source_table,r.penyewaan_id as source_id from public.penyewaan r where r.usaha_id=v_tenant
    union all
    select v_tenant,'RENTAL_DETAILS','detail_penyewaan',d.detail_penyewaan_id from public.detail_penyewaan d where d.usaha_id=v_tenant
    union all
    select v_tenant,'PAYMENTS','pembayaran',p.pembayaran_id from public.pembayaran p where p.usaha_id=v_tenant
    union all
    select v_tenant,'FINANCE_LEDGER','transaksi_keuangan',t.transaksi_keuangan_id from public.transaksi_keuangan t where t.usaha_id=v_tenant
    union all
    select v_tenant,'INVENTORY_UNITS','unit_barang',u.unit_barang_id from public.unit_barang u where u.usaha_id=v_tenant
    union all
    select v_tenant,'STOCK_SNAPSHOT','stok_barang',s.stok_barang_id from public.stok_barang s where s.usaha_id=v_tenant
    union all
    select v_tenant,'STOCK_MOVEMENTS','pergerakan_stok',m.pergerakan_stok_id from public.pergerakan_stok m where m.usaha_id=v_tenant
  )
  insert into app_private.spreadsheet_sync_queue
    (usaha_id,dataset,source_table,source_id,operation,source_version,status,next_attempt_at)
  select s.usaha_id,s.dataset,s.source_table,s.source_id,'upsert',clock_timestamp(),'pending',now()
  from source_rows s
  where p_force or not exists (
    select 1 from app_private.spreadsheet_sync_queue q
    where q.usaha_id=s.usaha_id and q.dataset=s.dataset
      and q.source_table=s.source_table and q.source_id=s.source_id
  )
  on conflict do nothing;

  get diagnostics v_inserted=row_count;
  return v_inserted;
end;
$$;
revoke all on function app_private.seed_spreadsheet_sync(boolean) from public,anon,authenticated;
grant execute on function app_private.seed_spreadsheet_sync(boolean) to service_role;

create or replace function app_private.invoke_google_sheets_sync(
  p_mode text default 'process',
  p_limit integer default 50
)
returns bigint language plpgsql security definer set search_path=''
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
    timeout_milliseconds:=15000
  ) into v_request_id;
  return v_request_id;
end;
$$;
revoke all on function app_private.invoke_google_sheets_sync(text,integer) from public,anon,authenticated;
grant execute on function app_private.invoke_google_sheets_sync(text,integer) to service_role;
