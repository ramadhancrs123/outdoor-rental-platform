-- Bind the workbook to one tenant so other businesses in a shared project can never enter this export.
alter table app_private.spreadsheet_integration_config
  add column if not exists usaha_id uuid;

update app_private.spreadsheet_integration_config c
set usaha_id=u.usaha_id,updated_at=now()
from public.usaha u
where c.integration_key='akasha_google_sheets'
  and u.slug='akasha-outdoor'
  and c.usaha_id is null;

alter table app_private.spreadsheet_integration_config
  alter column usaha_id set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname='spreadsheet_integration_config_usaha_fk'
      and conrelid='app_private.spreadsheet_integration_config'::regclass
  ) then
    alter table app_private.spreadsheet_integration_config
      add constraint spreadsheet_integration_config_usaha_fk
      foreign key (usaha_id) references public.usaha(usaha_id) on delete restrict;
  end if;
end;
$$;

create index if not exists spreadsheet_sync_queue_tenant_dataset_status_idx
  on app_private.spreadsheet_sync_queue(usaha_id,dataset,status,delivery_id);

create or replace function app_private.enqueue_spreadsheet_sync()
returns trigger language plpgsql security definer set search_path=''
as $$
declare
  v_row jsonb;
  v_id uuid;
  v_tenant uuid;
  v_allowed_tenant uuid;
  v_operation text;
  v_dataset text:=tg_argv[0];
  v_pk text:=tg_argv[1];
begin
  if tg_op='DELETE' then v_row:=to_jsonb(old); v_operation:='delete';
  else v_row:=to_jsonb(new); v_operation:='upsert'; end if;

  v_id:=(v_row->>v_pk)::uuid;
  v_tenant:=(v_row->>'usaha_id')::uuid;
  if v_id is null or v_tenant is null then return null; end if;

  select c.usaha_id into v_allowed_tenant
  from app_private.spreadsheet_integration_config c
  where c.integration_key='akasha_google_sheets';
  if v_allowed_tenant is null or v_tenant is distinct from v_allowed_tenant then
    return null;
  end if;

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

comment on column app_private.spreadsheet_integration_config.usaha_id is
  'Explicit tenant boundary: only this business can contribute rows to the linked Google Sheets workbook.';
