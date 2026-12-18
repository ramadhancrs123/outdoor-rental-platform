-- Dedicated one-way Supabase -> Google Sheets delivery pipeline.
-- Independent from public.outbox_event and existing business workflows.
create table if not exists app_private.spreadsheet_sync_queue (
  delivery_id bigint generated always as identity primary key,
  usaha_id uuid not null,
  dataset text not null check (dataset in ('RENTALS','RENTAL_DETAILS','PAYMENTS','FINANCE_LEDGER','INVENTORY_UNITS','STOCK_SNAPSHOT','STOCK_MOVEMENTS')),
  source_table text not null,
  source_id uuid not null,
  operation text not null default 'upsert' check (operation in ('upsert','delete')),
  source_version timestamptz not null default clock_timestamp(),
  status text not null default 'pending' check (status in ('pending','processing','delivered','failed')),
  attempt_count integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  delivered_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists spreadsheet_sync_queue_claim_idx on app_private.spreadsheet_sync_queue(next_attempt_at,delivery_id) where status in ('pending','failed');
create index if not exists spreadsheet_sync_queue_source_idx on app_private.spreadsheet_sync_queue(usaha_id,dataset,source_table,source_id,source_version desc);

create table if not exists app_private.spreadsheet_row_registry (
  registry_id bigint generated always as identity primary key,
  usaha_id uuid not null,
  dataset text not null,
  source_table text not null,
  source_id uuid not null,
  sheet_title text not null,
  sheet_row integer not null check (sheet_row >= 2),
  source_version timestamptz,
  synced_at timestamptz,
  unique(usaha_id,dataset,source_table,source_id),
  unique(sheet_title,sheet_row)
);
create table if not exists app_private.spreadsheet_sync_run (
  run_id bigint generated always as identity primary key,
  run_type text not null check (run_type in ('incremental','initial','reconcile','manual')),
  status text not null check (status in ('running','success','partial','failed')),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  claimed_count integer not null default 0,
  delivered_count integer not null default 0,
  failed_count integer not null default 0,
  details jsonb not null default '{}'::jsonb
);
create table if not exists app_private.spreadsheet_integration_config (
  integration_key text primary key check(integration_key='akasha_google_sheets'),
  spreadsheet_id text not null,
  enabled boolean not null default false,
  timezone text not null default 'Asia/Jakarta',
  last_initial_sync_at timestamptz,
  last_reconciled_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table app_private.spreadsheet_sync_queue enable row level security;
alter table app_private.spreadsheet_row_registry enable row level security;
alter table app_private.spreadsheet_sync_run enable row level security;
alter table app_private.spreadsheet_integration_config enable row level security;
revoke all on app_private.spreadsheet_sync_queue,app_private.spreadsheet_row_registry,app_private.spreadsheet_sync_run,app_private.spreadsheet_integration_config from public,anon,authenticated;
grant select,insert,update,delete on app_private.spreadsheet_sync_queue,app_private.spreadsheet_row_registry,app_private.spreadsheet_sync_run,app_private.spreadsheet_integration_config to service_role;
grant usage,select on all sequences in schema app_private to service_role;

create or replace function app_private.enqueue_spreadsheet_sync()
returns trigger language plpgsql security definer set search_path=''
as $$
declare v_row jsonb; v_id uuid; v_tenant uuid; v_operation text; v_dataset text:=tg_argv[0]; v_pk text:=tg_argv[1];
begin
  if tg_op='DELETE' then v_row:=to_jsonb(old); v_operation:='delete';
  else v_row:=to_jsonb(new); v_operation:='upsert'; end if;
  v_id:=(v_row->>v_pk)::uuid; v_tenant:=(v_row->>'usaha_id')::uuid;
  if v_id is null or v_tenant is null then return null; end if;
  insert into app_private.spreadsheet_sync_queue(usaha_id,dataset,source_table,source_id,operation,source_version,status,next_attempt_at)
  values(v_tenant,v_dataset,tg_table_name,v_id,v_operation,clock_timestamp(),'pending',now());
  return null;
end;
$$;
revoke all on function app_private.enqueue_spreadsheet_sync() from public,anon,authenticated;

drop trigger if exists trg_sheets_rentals on public.penyewaan;
create trigger trg_sheets_rentals after insert or update or delete on public.penyewaan for each row execute function app_private.enqueue_spreadsheet_sync('RENTALS','penyewaan_id');
drop trigger if exists trg_sheets_rental_details on public.detail_penyewaan;
create trigger trg_sheets_rental_details after insert or update or delete on public.detail_penyewaan for each row execute function app_private.enqueue_spreadsheet_sync('RENTAL_DETAILS','detail_penyewaan_id');
drop trigger if exists trg_sheets_payments on public.pembayaran;
create trigger trg_sheets_payments after insert or update or delete on public.pembayaran for each row execute function app_private.enqueue_spreadsheet_sync('PAYMENTS','pembayaran_id');
drop trigger if exists trg_sheets_finance_ledger on public.transaksi_keuangan;
create trigger trg_sheets_finance_ledger after insert or update or delete on public.transaksi_keuangan for each row execute function app_private.enqueue_spreadsheet_sync('FINANCE_LEDGER','transaksi_keuangan_id');
drop trigger if exists trg_sheets_inventory_units on public.unit_barang;
create trigger trg_sheets_inventory_units after insert or update or delete on public.unit_barang for each row execute function app_private.enqueue_spreadsheet_sync('INVENTORY_UNITS','unit_barang_id');
drop trigger if exists trg_sheets_stock_snapshot on public.stok_barang;
create trigger trg_sheets_stock_snapshot after insert or update or delete on public.stok_barang for each row execute function app_private.enqueue_spreadsheet_sync('STOCK_SNAPSHOT','stok_barang_id');
drop trigger if exists trg_sheets_stock_movements on public.pergerakan_stok;
create trigger trg_sheets_stock_movements after insert or update or delete on public.pergerakan_stok for each row execute function app_private.enqueue_spreadsheet_sync('STOCK_MOVEMENTS','pergerakan_stok_id');

insert into app_private.spreadsheet_integration_config(integration_key,spreadsheet_id,enabled,timezone)
values('akasha_google_sheets','1tE-EJEfDbd29G2x-wj44_uLsJr7-KYBN_unnUe4U4x8',false,'Asia/Jakarta')
on conflict(integration_key) do update set spreadsheet_id=excluded.spreadsheet_id,timezone=excluded.timezone,updated_at=now();

comment on table app_private.spreadsheet_sync_queue is 'Dedicated durable queue for one-way Google Sheets sync; independent from public.outbox_event.';
comment on table app_private.spreadsheet_row_registry is 'Stable mapping from source entities to Google Sheets rows for idempotent upserts.';
comment on table app_private.spreadsheet_sync_run is 'Audit trail for incremental, initial and reconciliation runs.';
comment on table app_private.spreadsheet_integration_config is 'Server-only configuration and rollout gate for Akasha Google Sheets integration.';
