-- Narrow public RPC gateway for the service-role Edge Function.
-- app_private remains unexposed; callers cannot choose arbitrary SQL or table names.
create or replace function public.google_sheets_worker_command(
  p_command text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_count integer;
  v_run_id bigint;
  v_row integer;
  v_ok boolean;
begin
  p_payload := coalesce(p_payload,'{}'::jsonb);

  case p_command
    when 'verify' then
      v_ok := app_private.verify_google_sheets_sync_request(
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

    when 'seed_initial' then
      v_count := app_private.seed_spreadsheet_initial_sync();
      return jsonb_build_object('seeded',v_count);

    when 'seed_reconcile' then
      v_count := app_private.seed_spreadsheet_sync(true);
      return jsonb_build_object('seeded',v_count);

    when 'start_run' then
      v_run_id := app_private.start_spreadsheet_sync_run(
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
      v_row := app_private.allocate_spreadsheet_sync_row(
        (p_payload->>'usaha_id')::uuid,
        p_payload->>'dataset',
        p_payload->>'source_table',
        (p_payload->>'source_id')::uuid
      );
      return jsonb_build_object('sheet_row',v_row);

    when 'finish_delivery' then
      v_ok := app_private.finish_spreadsheet_sync_delivery(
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
comment on function public.google_sheets_worker_command(text,jsonb) is
  'Restricted service-role-only gateway into private Google Sheets worker queue operations. No public or authenticated access.';
