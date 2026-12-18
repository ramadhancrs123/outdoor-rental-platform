-- Worker contract: request HMAC validation, replay protection, queue claims, stable row allocation and initial backfill.
create table if not exists app_private.spreadsheet_sync_request_nonce (
  nonce uuid primary key,
  request_timestamp bigint not null,
  created_at timestamptz not null default now()
);
create index if not exists spreadsheet_sync_request_nonce_created_idx
  on app_private.spreadsheet_sync_request_nonce(created_at);

alter table app_private.spreadsheet_sync_request_nonce enable row level security;
revoke all on app_private.spreadsheet_sync_request_nonce from public,anon,authenticated;
grant usage on schema app_private to service_role;

-- Pending or failed updates to an entity are coalesced. A processing event is never mutated;
-- a subsequent change is represented by a new queue row.
create unique index if not exists spreadsheet_sync_queue_pending_entity_uq
  on app_private.spreadsheet_sync_queue(usaha_id,dataset,source_table,source_id)
  where status in ('pending','failed');

create or replace function app_private.enqueue_spreadsheet_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb;
  v_id uuid;
  v_tenant uuid;
  v_operation text;
  v_dataset text := tg_argv[0];
  v_pk text := tg_argv[1];
begin
  if tg_op = 'DELETE' then
    v_row := to_jsonb(old);
    v_operation := 'delete';
  else
    v_row := to_jsonb(new);
    v_operation := 'upsert';
  end if;

  v_id := (v_row ->> v_pk)::uuid;
  v_tenant := (v_row ->> 'usaha_id')::uuid;
  if v_id is null or v_tenant is null then
    return null;
  end if;

  insert into app_private.spreadsheet_sync_queue
    (usaha_id,dataset,source_table,source_id,operation,source_version,status,next_attempt_at)
  values
    (v_tenant,v_dataset,tg_table_name,v_id,v_operation,clock_timestamp(),'pending',now())
  on conflict (usaha_id,dataset,source_table,source_id)
    where status in ('pending','failed')
  do update set
    operation = excluded.operation,
    source_version = excluded.source_version,
    next_attempt_at = now(),
    last_error = null,
    updated_at = now();

  return null;
end;
$$;
revoke all on function app_private.enqueue_spreadsheet_sync() from public,anon,authenticated;

create or replace function app_private.verify_google_sheets_sync_request(
  p_timestamp bigint,
  p_nonce uuid,
  p_signature text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text;
  v_expected text;
  v_message text;
begin
  if p_timestamp is null or p_nonce is null or p_signature is null then
    return false;
  end if;
  if abs(extract(epoch from now())::bigint - p_timestamp) > 300 then
    return false;
  end if;

  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'google_sheets_sync_hmac_secret'
  limit 1;

  if v_secret is null or length(v_secret) < 32 then
    return false;
  end if;

  v_message := p_timestamp::text || E'\n' || p_nonce::text ||
    E'\nPOST:/functions/v1/google-sheets-sync-worker';
  v_expected := encode(extensions.hmac(v_message,v_secret,'sha256'),'hex');

  if lower(replace(p_signature,'sha256=','')) <> v_expected then
    return false;
  end if;

  insert into app_private.spreadsheet_sync_request_nonce(nonce,request_timestamp)
  values(p_nonce,p_timestamp)
  on conflict do nothing;

  return found;
end;
$$;

create or replace function app_private.claim_spreadsheet_sync_batch(p_limit integer default 25)
returns table (
  delivery_id bigint,
  usaha_id uuid,
  dataset text,
  source_table text,
  source_id uuid,
  operation text,
  source_version timestamptz,
  attempt_count integer
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with candidate as (
    select q.delivery_id
    from app_private.spreadsheet_sync_queue q
    where q.status in ('pending','failed')
      and q.next_attempt_at <= now()
    order by q.delivery_id
    for update skip locked
    limit least(greatest(coalesce(p_limit,25),1),100)
  )
  update app_private.spreadsheet_sync_queue q
  set status = 'processing',
      attempt_count = q.attempt_count + 1,
      locked_at = now(),
      updated_at = now()
  from candidate c
  where q.delivery_id = c.delivery_id
  returning q.delivery_id,q.usaha_id,q.dataset,q.source_table,q.source_id,
    q.operation,q.source_version,q.attempt_count;
end;
$$;

create or replace function app_private.allocate_spreadsheet_sync_row(
  p_usaha_id uuid,
  p_dataset text,
  p_source_table text,
  p_source_id uuid
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sheet text;
  v_row integer;
begin
  if p_dataset not in ('RENTALS','RENTAL_DETAILS','PAYMENTS','FINANCE_LEDGER','INVENTORY_UNITS','STOCK_SNAPSHOT','STOCK_MOVEMENTS') then
    raise exception 'Unsupported spreadsheet dataset';
  end if;
  v_sheet := p_dataset;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('spreadsheet-row:' || v_sheet,0));

  select r.sheet_row into v_row
  from app_private.spreadsheet_row_registry r
  where r.usaha_id=p_usaha_id and r.dataset=p_dataset
    and r.source_table=p_source_table and r.source_id=p_source_id;

  if v_row is not null then
    return v_row;
  end if;

  select coalesce(max(r.sheet_row),1)+1 into v_row
  from app_private.spreadsheet_row_registry r
  where r.sheet_title=v_sheet;

  insert into app_private.spreadsheet_row_registry
    (usaha_id,dataset,source_table,source_id,sheet_title,sheet_row)
  values
    (p_usaha_id,p_dataset,p_source_table,p_source_id,v_sheet,v_row)
  on conflict (usaha_id,dataset,source_table,source_id) do nothing;

  select r.sheet_row into v_row
  from app_private.spreadsheet_row_registry r
  where r.usaha_id=p_usaha_id and r.dataset=p_dataset
    and r.source_table=p_source_table and r.source_id=p_source_id;

  return v_row;
end;
$$;

create or replace function app_private.finish_spreadsheet_sync_delivery(
  p_delivery_id bigint,
  p_success boolean,
  p_error text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_delivery app_private.spreadsheet_sync_queue%rowtype;
  v_delay integer;
begin
  select * into v_delivery
  from app_private.spreadsheet_sync_queue
  where delivery_id=p_delivery_id
  for update;

  if not found then return false; end if;
  if v_delivery.status='delivered' then return true; end if;
  if v_delivery.status <> 'processing' then return false; end if;

  if p_success then
    update app_private.spreadsheet_sync_queue
    set status='delivered', delivered_at=now(), locked_at=null,
        last_error=null, updated_at=now()
    where delivery_id=p_delivery_id;

    update app_private.spreadsheet_row_registry
    set source_version=v_delivery.source_version, synced_at=now()
    where usaha_id=v_delivery.usaha_id and dataset=v_delivery.dataset
      and source_table=v_delivery.source_table and source_id=v_delivery.source_id;
  else
    v_delay := least(3600,30 * (2 ^ least(greatest(v_delivery.attempt_count-1,0),7)));
    update app_private.spreadsheet_sync_queue
    set status='failed', locked_at=null,
        next_attempt_at=now() + make_interval(secs=>v_delay),
        last_error=left(coalesce(p_error,'Unknown Google Sheets sync error'),500),
        updated_at=now()
    where delivery_id=p_delivery_id;
  end if;
  return true;
end;
$$;

create or replace function app_private.seed_spreadsheet_initial_sync()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_inserted integer;
begin
  select u.usaha_id into v_tenant
  from public.usaha u
  where u.slug='akasha-outdoor'
  limit 1;
  if v_tenant is null then
    raise exception 'Akasha Outdoor tenant was not found';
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
  where not exists (
    select 1 from app_private.spreadsheet_sync_queue q
    where q.usaha_id=s.usaha_id and q.dataset=s.dataset
      and q.source_table=s.source_table and q.source_id=s.source_id
  )
  on conflict do nothing;

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$$;

create or replace function app_private.start_spreadsheet_sync_run(p_run_type text default 'incremental')
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare v_run bigint;
begin
  insert into app_private.spreadsheet_sync_run(run_type,status)
  values(p_run_type,'running')
  returning run_id into v_run;
  return v_run;
end;
$$;

revoke all on function app_private.verify_google_sheets_sync_request(bigint,uuid,text) from public,anon,authenticated;
revoke all on function app_private.claim_spreadsheet_sync_batch(integer) from public,anon,authenticated;
revoke all on function app_private.allocate_spreadsheet_sync_row(uuid,text,text,uuid) from public,anon,authenticated;
revoke all on function app_private.finish_spreadsheet_sync_delivery(bigint,boolean,text) from public,anon,authenticated;
revoke all on function app_private.seed_spreadsheet_initial_sync() from public,anon,authenticated;
revoke all on function app_private.start_spreadsheet_sync_run(text) from public,anon,authenticated;
grant execute on function app_private.verify_google_sheets_sync_request(bigint,uuid,text) to service_role;
grant execute on function app_private.claim_spreadsheet_sync_batch(integer) to service_role;
grant execute on function app_private.allocate_spreadsheet_sync_row(uuid,text,text,uuid) to service_role;
grant execute on function app_private.finish_spreadsheet_sync_delivery(bigint,boolean,text) to service_role;
grant execute on function app_private.seed_spreadsheet_initial_sync() to service_role;
grant execute on function app_private.start_spreadsheet_sync_run(text) to service_role;

comment on table app_private.spreadsheet_sync_request_nonce is 'One-time nonces for timestamped HMAC authentication of internal Sheets worker invocations.';
