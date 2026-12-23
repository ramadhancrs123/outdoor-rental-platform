-- Tenant-scoped read-only Google Sheets delivery status for Akasha Assistant.
-- Does not expose spreadsheet identifiers, queue payloads, row data, or worker error text.
create or replace function public.akasha_assistant_spreadsheet_sync_status(
  p_usaha_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin_id uuid;
  v_config record;
  v_datasets jsonb;
  v_now timestamptz := clock_timestamp();
begin
  v_admin_id := app_private.assert_finance_admin(p_usaha_id);

  select
    c.enabled,
    c.timezone,
    c.last_initial_sync_at,
    c.last_reconciled_at,
    c.updated_at
  into v_config
  from app_private.spreadsheet_integration_config c
  where c.integration_key = 'akasha_google_sheets'
    and c.usaha_id = p_usaha_id;

  if not found then
    return jsonb_build_object(
      'configured', false,
      'enabled', false,
      'status', 'not_configured',
      'datasets', '[]'::jsonb,
      'generated_at', v_now,
      'note', 'Integrasi Google Sheets belum dikonfigurasi untuk Usaha aktif.'
    );
  end if;

  with expected_datasets(dataset, sort_order) as (
    values
      ('RENTALS', 1),
      ('RENTAL_DETAILS', 2),
      ('PAYMENTS', 3),
      ('FINANCE_LEDGER', 4),
      ('INVENTORY_UNITS', 5),
      ('STOCK_SNAPSHOT', 6),
      ('STOCK_MOVEMENTS', 7),
      ('SMART_BOOKINGS', 8)
  ),
  queue_counts as (
    select
      q.dataset,
      count(*) filter (where q.status = 'pending')::integer as pending_count,
      count(*) filter (where q.status = 'processing')::integer as processing_count,
      count(*) filter (where q.status = 'failed')::integer as failed_count,
      count(*) filter (where q.status = 'delivered')::integer as delivered_count,
      max(q.delivered_at) filter (where q.status = 'delivered') as last_delivered_at,
      max(q.updated_at) filter (where q.status in ('pending', 'processing', 'failed')) as last_open_update_at
    from app_private.spreadsheet_sync_queue q
    where q.usaha_id = p_usaha_id
    group by q.dataset
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'dataset', d.dataset,
        'pending_count', coalesce(q.pending_count, 0),
        'processing_count', coalesce(q.processing_count, 0),
        'failed_count', coalesce(q.failed_count, 0),
        'delivered_count', coalesce(q.delivered_count, 0),
        'last_delivered_at', q.last_delivered_at,
        'last_open_update_at', q.last_open_update_at,
        'status',
          case
            when not v_config.enabled then 'disabled'
            when coalesce(q.failed_count, 0) > 0 then 'attention'
            when coalesce(q.pending_count, 0) + coalesce(q.processing_count, 0) > 0 then 'pending'
            when q.last_delivered_at is not null then 'synced'
            else 'no_delivery_record'
          end
      )
      order by d.sort_order
    ),
    '[]'::jsonb
  )
  into v_datasets
  from expected_datasets d
  left join queue_counts q on q.dataset = d.dataset;

  return jsonb_build_object(
    'configured', true,
    'enabled', v_config.enabled,
    'status',
      case
        when not v_config.enabled then 'disabled'
        when exists (
          select 1 from app_private.spreadsheet_sync_queue q
          where q.usaha_id = p_usaha_id and q.status = 'failed'
        ) then 'attention'
        when exists (
          select 1 from app_private.spreadsheet_sync_queue q
          where q.usaha_id = p_usaha_id and q.status in ('pending', 'processing')
        ) then 'pending'
        else 'healthy'
      end,
    'timezone', coalesce(nullif(v_config.timezone, ''), 'Asia/Jakarta'),
    'last_initial_sync_at', v_config.last_initial_sync_at,
    'last_reconciled_at', v_config.last_reconciled_at,
    'config_updated_at', v_config.updated_at,
    'datasets', v_datasets,
    'generated_at', v_now,
    'note', 'Status agregat antrean per dataset. Tidak menyertakan spreadsheet ID, row data, payload, atau pesan error worker.'
  );
end;
$function$;

revoke all on function public.akasha_assistant_spreadsheet_sync_status(uuid) from public, anon;
grant execute on function public.akasha_assistant_spreadsheet_sync_status(uuid) to authenticated;

comment on function public.akasha_assistant_spreadsheet_sync_status(uuid) is
  'Read-only tenant-scoped aggregate Google Sheets delivery status for authenticated admins; never returns spreadsheet ID, queue payload, or raw errors.';
