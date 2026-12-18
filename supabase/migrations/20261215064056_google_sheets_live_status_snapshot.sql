-- Read-only status snapshot for the restricted service-role worker.
-- Counts use current tenant tables; delivery state is sourced from the durable sync queue.
create or replace function public.google_sheets_worker_status_snapshot()
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
  v_tenant uuid;
  v_result jsonb;
begin
  select c.usaha_id into v_tenant
  from app_private.spreadsheet_integration_config c
  where c.integration_key='akasha_google_sheets'
    and c.enabled=true;
  if v_tenant is null then
    raise exception 'Google Sheets integration is disabled or not configured';
  end if;

  with source_counts(dataset,sort_order,row_count) as (
    select 'RENTALS',1,count(*)::integer from public.penyewaan where usaha_id=v_tenant
    union all
    select 'RENTAL_DETAILS',2,count(*)::integer from public.detail_penyewaan where usaha_id=v_tenant
    union all
    select 'PAYMENTS',3,count(*)::integer from public.pembayaran where usaha_id=v_tenant
    union all
    select 'FINANCE_LEDGER',4,count(*)::integer from public.transaksi_keuangan where usaha_id=v_tenant
    union all
    select 'INVENTORY_UNITS',5,count(*)::integer from public.unit_barang where usaha_id=v_tenant
    union all
    select 'STOCK_SNAPSHOT',6,count(*)::integer from public.stok_barang where usaha_id=v_tenant
    union all
    select 'STOCK_MOVEMENTS',7,count(*)::integer from public.pergerakan_stok where usaha_id=v_tenant
  ),
  queue_counts as (
    select q.dataset,
      max(q.delivered_at) filter(where q.status='delivered') as last_synced_at,
      count(*) filter(where q.status='pending')::integer as pending_count,
      count(*) filter(where q.status='processing')::integer as processing_count,
      count(*) filter(where q.status='failed')::integer as failed_count
    from app_private.spreadsheet_sync_queue q
    where q.usaha_id=v_tenant
    group by q.dataset
  )
  select jsonb_build_object(
    'tenant_id',v_tenant,
    'generated_at',now(),
    'datasets',coalesce(jsonb_agg(jsonb_build_object(
      'dataset',s.dataset,
      'row_count',s.row_count,
      'last_synced_at',q.last_synced_at,
      'pending_count',coalesce(q.pending_count,0),
      'processing_count',coalesce(q.processing_count,0),
      'failed_count',coalesce(q.failed_count,0),
      'status',case
        when coalesce(q.failed_count,0)>0 then 'Error'
        when coalesce(q.pending_count,0)+coalesce(q.processing_count,0)>0 then 'Tertunda'
        else 'Berhasil'
      end
    ) order by s.sort_order),'[]'::jsonb)
  ) into v_result
  from source_counts s
  left join queue_counts q on q.dataset=s.dataset;

  return v_result;
end;
$$;

revoke all on function public.google_sheets_worker_status_snapshot() from public,anon,authenticated;
grant execute on function public.google_sheets_worker_status_snapshot() to service_role;
comment on function public.google_sheets_worker_status_snapshot() is
  'Returns only seven whitelisted dataset counts and aggregate delivery states for the Akasha workbook; service_role only.';
