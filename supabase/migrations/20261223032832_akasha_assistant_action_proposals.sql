-- Durable AI action proposals and approvals.
-- These tables persist human decisions independently from chat retention.
create table if not exists app_private.akasha_assistant_action_proposals (
  proposal_id uuid primary key default gen_random_uuid(),
  usaha_id uuid not null references public.usaha(usaha_id) on delete restrict,
  created_by_admin_id uuid not null references public.akun_admin(akun_admin_id) on delete restrict,
  conversation_id uuid,
  request_id uuid,
  action_key text not null,
  target_type text not null,
  target_id uuid,
  title text not null,
  summary text not null,
  reason text not null,
  risk_class text not null check (risk_class in ('R2', 'R3', 'R4')),
  current_state jsonb not null default '{}'::jsonb,
  proposed_change jsonb not null default '{}'::jsonb,
  source_refs jsonb not null default '[]'::jsonb,
  expected_updated_at timestamptz,
  idempotency_key uuid not null,
  status text not null default 'pending_approval'
    check (status in ('pending_approval', 'approved', 'rejected', 'expired', 'executing', 'executed', 'failed', 'stale', 'cancelled')),
  expires_at timestamptz not null,
  approved_by_admin_id uuid references public.akun_admin(akun_admin_id) on delete restrict,
  approved_at timestamptz,
  rejected_by_admin_id uuid references public.akun_admin(akun_admin_id) on delete restrict,
  rejected_at timestamptz,
  decision_note text,
  executed_by_admin_id uuid references public.akun_admin(akun_admin_id) on delete restrict,
  executed_at timestamptz,
  execution_result jsonb,
  verification_result jsonb,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (usaha_id, created_by_admin_id, idempotency_key)
);

create index if not exists akasha_assistant_action_proposals_tenant_status_created_idx
  on app_private.akasha_assistant_action_proposals (usaha_id, status, created_at desc);

create index if not exists akasha_assistant_action_proposals_conversation_idx
  on app_private.akasha_assistant_action_proposals (usaha_id, conversation_id, created_at desc);

create table if not exists app_private.akasha_assistant_action_audit (
  audit_id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references app_private.akasha_assistant_action_proposals(proposal_id) on delete restrict,
  usaha_id uuid not null references public.usaha(usaha_id) on delete restrict,
  actor_admin_id uuid not null references public.akun_admin(akun_admin_id) on delete restrict,
  event_type text not null check (event_type in (
    'proposal_created', 'proposal_approved', 'proposal_rejected',
    'proposal_expired', 'execution_started', 'execution_succeeded',
    'execution_failed', 'execution_stale', 'proposal_cancelled'
  )),
  event_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp()
);

create index if not exists akasha_assistant_action_audit_proposal_created_idx
  on app_private.akasha_assistant_action_audit (proposal_id, created_at);

revoke all on table app_private.akasha_assistant_action_proposals from public, anon, authenticated;
revoke all on table app_private.akasha_assistant_action_audit from public, anon, authenticated;

create or replace function public.akasha_assistant_create_action_proposal(
  p_auth_user_id uuid,
  p_usaha_id uuid,
  p_conversation_id uuid,
  p_request_id uuid,
  p_action_key text,
  p_target_type text,
  p_target_id uuid,
  p_title text,
  p_summary text,
  p_reason text,
  p_current_state jsonb,
  p_proposed_change jsonb,
  p_source_refs jsonb,
  p_expected_updated_at timestamptz,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin_id uuid;
  v_risk_class text;
  v_expires_at timestamptz := clock_timestamp() + interval '15 minutes';
  v_row app_private.akasha_assistant_action_proposals%rowtype;
  v_existing app_private.akasha_assistant_action_proposals%rowtype;
begin
  if p_auth_user_id is null or auth.uid() is distinct from p_auth_user_id then
    raise exception using errcode = '42501', message = 'AUTHENTICATED_ACTOR_MISMATCH';
  end if;

  v_admin_id := app_private.assert_finance_admin(p_usaha_id);

  if p_action_key is null or p_action_key not in (
    'booking.confirm', 'booking.resolve_change', 'booking.checkout',
    'rental.assign_units', 'rental.handover', 'rental.extend_tolerance',
    'return.process_unit', 'inspection.start', 'inspection.complete',
    'maintenance.create', 'maintenance.start', 'maintenance.complete',
    'purchase.create_draft', 'purchase.commit', 'purchase.receive',
    'catalog.update', 'catalog.update_tariff', 'catalog.update_package',
    'renter.update_profile', 'sales.checkout',
    'finance.record_payment', 'finance.record_expense', 'finance.transfer',
    'inventory.move_unit', 'inventory.adjust_quantity',
    'promotion.publish', 'loyalty.update_policy',
    'customer_message.send'
  ) then
    raise exception using errcode = '22023', message = 'ACTION_KEY_NOT_ALLOWED';
  end if;

  if p_target_type is null or p_target_type not in (
    'smart_booking', 'rental', 'unit', 'return', 'inspection',
    'maintenance', 'purchase', 'product', 'package', 'renter',
    'sale', 'finance_account', 'promotion', 'loyalty_policy', 'customer'
  ) then
    raise exception using errcode = '22023', message = 'TARGET_TYPE_NOT_ALLOWED';
  end if;

  if nullif(btrim(p_title), '') is null or length(p_title) > 120
     or nullif(btrim(p_summary), '') is null or length(p_summary) > 320
     or nullif(btrim(p_reason), '') is null or length(p_reason) > 500 then
    raise exception using errcode = '22023', message = 'PROPOSAL_TEXT_INVALID';
  end if;

  if jsonb_typeof(coalesce(p_current_state, '{}'::jsonb)) <> 'object'
     or jsonb_typeof(coalesce(p_proposed_change, '{}'::jsonb)) <> 'object'
     or jsonb_typeof(coalesce(p_source_refs, '[]'::jsonb)) <> 'array'
     or pg_column_size(coalesce(p_current_state, '{}'::jsonb)) > 16000
     or pg_column_size(coalesce(p_proposed_change, '{}'::jsonb)) > 16000
     or pg_column_size(coalesce(p_source_refs, '[]'::jsonb)) > 8000 then
    raise exception using errcode = '22023', message = 'PROPOSAL_PAYLOAD_INVALID';
  end if;

  if jsonb_array_length(coalesce(p_source_refs, '[]'::jsonb)) > 12 then
    raise exception using errcode = '22023', message = 'PROPOSAL_SOURCE_LIMIT_EXCEEDED';
  end if;

  v_risk_class := case
    when p_action_key in (
      'booking.checkout', 'purchase.commit', 'purchase.receive', 'sales.checkout',
      'finance.record_payment', 'finance.record_expense', 'finance.transfer',
      'inventory.adjust_quantity', 'loyalty.update_policy'
    ) then 'R4'
    when p_action_key in ('catalog.update', 'catalog.update_tariff', 'catalog.update_package',
      'customer_message.send') then 'R2'
    else 'R3'
  end;

  if p_idempotency_key is null then
    raise exception using errcode = '22023', message = 'IDEMPOTENCY_KEY_REQUIRED';
  end if;

  insert into app_private.akasha_assistant_action_proposals (
    usaha_id, created_by_admin_id, conversation_id, request_id,
    action_key, target_type, target_id, title, summary, reason,
    risk_class, current_state, proposed_change, source_refs,
    expected_updated_at, idempotency_key, expires_at
  )
  values (
    p_usaha_id, v_admin_id, p_conversation_id, p_request_id,
    p_action_key, p_target_type, p_target_id, btrim(p_title), btrim(p_summary), btrim(p_reason),
    v_risk_class, coalesce(p_current_state, '{}'::jsonb),
    coalesce(p_proposed_change, '{}'::jsonb), coalesce(p_source_refs, '[]'::jsonb),
    p_expected_updated_at, p_idempotency_key, v_expires_at
  )
  on conflict (usaha_id, created_by_admin_id, idempotency_key) do nothing
  returning * into v_row;

  if v_row.proposal_id is null then
    select *
    into v_existing
    from app_private.akasha_assistant_action_proposals
    where usaha_id = p_usaha_id
      and created_by_admin_id = v_admin_id
      and idempotency_key = p_idempotency_key;

    if v_existing.action_key is distinct from p_action_key
       or v_existing.target_type is distinct from p_target_type
       or v_existing.target_id is distinct from p_target_id
       or v_existing.proposed_change is distinct from coalesce(p_proposed_change, '{}'::jsonb) then
      raise exception using errcode = '23505', message = 'IDEMPOTENCY_KEY_CONFLICT';
    end if;
    v_row := v_existing;
  else
    insert into app_private.akasha_assistant_action_audit (
      proposal_id, usaha_id, actor_admin_id, event_type, event_metadata
    )
    values (
      v_row.proposal_id, p_usaha_id, v_admin_id, 'proposal_created',
      jsonb_build_object('action_key', p_action_key, 'risk_class', v_risk_class)
    );
  end if;

  return jsonb_build_object(
    'proposal_id', v_row.proposal_id,
    'action_key', v_row.action_key,
    'target_type', v_row.target_type,
    'target_id', v_row.target_id,
    'title', v_row.title,
    'summary', v_row.summary,
    'reason', v_row.reason,
    'risk_class', v_row.risk_class,
    'status', v_row.status,
    'expires_at', v_row.expires_at,
    'idempotent_replay', v_row.created_at < v_expires_at - interval '15 minutes'
  );
end;
$function$;

create or replace function public.akasha_assistant_list_action_proposals(
  p_auth_user_id uuid,
  p_usaha_id uuid,
  p_conversation_id uuid default null,
  p_status text default 'pending_approval',
  p_limit integer default 20
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin_id uuid;
  v_rows jsonb;
  v_limit integer := greatest(1, least(coalesce(p_limit, 20), 50));
begin
  if p_auth_user_id is null or auth.uid() is distinct from p_auth_user_id then
    raise exception using errcode = '42501', message = 'AUTHENTICATED_ACTOR_MISMATCH';
  end if;
  v_admin_id := app_private.assert_finance_admin(p_usaha_id);

  if coalesce(p_status, 'pending_approval') not in ('all', 'pending_approval', 'approved', 'rejected', 'expired', 'executing', 'executed', 'failed', 'stale', 'cancelled') then
    raise exception using errcode = '22023', message = 'PROPOSAL_STATUS_INVALID';
  end if;

  with expired as (
    update app_private.akasha_assistant_action_proposals
    set status = 'expired', updated_at = clock_timestamp()
    where usaha_id = p_usaha_id and status = 'pending_approval' and expires_at <= clock_timestamp()
    returning proposal_id, usaha_id, created_by_admin_id
  )
  insert into app_private.akasha_assistant_action_audit (
    proposal_id, usaha_id, actor_admin_id, event_type, event_metadata
  )
  select
    e.proposal_id, e.usaha_id, v_admin_id, 'proposal_expired',
    jsonb_build_object('expired_by_list_read', true, 'created_by_admin_id', e.created_by_admin_id)
  from expired e;

  select coalesce(jsonb_agg(to_jsonb(p) order by p.created_at desc), '[]'::jsonb)
  into v_rows
  from (
    select
      proposal_id, conversation_id, request_id, action_key, target_type, target_id,
      title, summary, reason, risk_class, current_state, proposed_change, source_refs,
      expected_updated_at, status, expires_at, approved_by_admin_id, approved_at,
      rejected_by_admin_id, rejected_at, decision_note, created_at, updated_at
    from app_private.akasha_assistant_action_proposals
    where usaha_id = p_usaha_id
      and (p_conversation_id is null or conversation_id = p_conversation_id)
      and (coalesce(p_status, 'pending_approval') = 'all' or status = coalesce(p_status, 'pending_approval'))
    order by created_at desc
    limit v_limit
  ) p;

  return jsonb_build_object('proposals', v_rows, 'limit', v_limit, 'as_of', clock_timestamp());
end;
$function$;

create or replace function public.akasha_assistant_decide_action_proposal(
  p_auth_user_id uuid,
  p_usaha_id uuid,
  p_proposal_id uuid,
  p_decision text,
  p_decision_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_admin_id uuid;
  v_row app_private.akasha_assistant_action_proposals%rowtype;
  v_status text;
begin
  if p_auth_user_id is null or auth.uid() is distinct from p_auth_user_id then
    raise exception using errcode = '42501', message = 'AUTHENTICATED_ACTOR_MISMATCH';
  end if;
  v_admin_id := app_private.assert_finance_admin(p_usaha_id);

  if p_decision is null or p_decision not in ('approve', 'reject') then
    raise exception using errcode = '22023', message = 'PROPOSAL_DECISION_INVALID';
  end if;
  if p_decision_note is not null and length(p_decision_note) > 500 then
    raise exception using errcode = '22023', message = 'PROPOSAL_DECISION_NOTE_TOO_LONG';
  end if;

  select *
  into v_row
  from app_private.akasha_assistant_action_proposals
  where proposal_id = p_proposal_id and usaha_id = p_usaha_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'PROPOSAL_NOT_FOUND';
  end if;
  if v_row.status <> 'pending_approval' then
    raise exception using errcode = '55000', message = 'PROPOSAL_NOT_PENDING';
  end if;
  if v_row.expires_at <= clock_timestamp() then
    update app_private.akasha_assistant_action_proposals
    set status = 'expired', updated_at = clock_timestamp()
    where proposal_id = v_row.proposal_id
    returning * into v_row;

    insert into app_private.akasha_assistant_action_audit (
      proposal_id, usaha_id, actor_admin_id, event_type, event_metadata
    )
    values (
      v_row.proposal_id, p_usaha_id, v_admin_id, 'proposal_expired',
      jsonb_build_object('expired_at', v_row.expires_at)
    );

    return jsonb_build_object(
      'proposal_id', v_row.proposal_id,
      'status', 'expired',
      'risk_class', v_row.risk_class,
      'expires_at', v_row.expires_at
    );
  end if;
  if v_row.risk_class = 'R4' and v_row.created_by_admin_id = v_admin_id then
    raise exception using errcode = '42501', message = 'SECOND_APPROVER_REQUIRED';
  end if;

  v_status := case when p_decision = 'approve' then 'approved' else 'rejected' end;
  update app_private.akasha_assistant_action_proposals
  set status = v_status,
      approved_by_admin_id = case when p_decision = 'approve' then v_admin_id else null end,
      approved_at = case when p_decision = 'approve' then clock_timestamp() else null end,
      rejected_by_admin_id = case when p_decision = 'reject' then v_admin_id else null end,
      rejected_at = case when p_decision = 'reject' then clock_timestamp() else null end,
      decision_note = nullif(btrim(coalesce(p_decision_note, '')), ''),
      updated_at = clock_timestamp()
  where proposal_id = v_row.proposal_id
  returning * into v_row;

  insert into app_private.akasha_assistant_action_audit (
    proposal_id, usaha_id, actor_admin_id, event_type, event_metadata
  )
  values (
    v_row.proposal_id, p_usaha_id, v_admin_id,
    case when p_decision = 'approve' then 'proposal_approved' else 'proposal_rejected' end,
    jsonb_build_object('risk_class', v_row.risk_class, 'note', nullif(btrim(coalesce(p_decision_note, '')), ''))
  );

  return jsonb_build_object(
    'proposal_id', v_row.proposal_id,
    'status', v_row.status,
    'risk_class', v_row.risk_class,
    'approved_by_admin_id', v_row.approved_by_admin_id,
    'approved_at', v_row.approved_at,
    'rejected_by_admin_id', v_row.rejected_by_admin_id,
    'rejected_at', v_row.rejected_at,
    'decision_note', v_row.decision_note,
    'updated_at', v_row.updated_at
  );
end;
$function$;

revoke all on function public.akasha_assistant_create_action_proposal(
  uuid, uuid, uuid, uuid, text, text, uuid, text, text, text, jsonb, jsonb, jsonb, timestamptz, uuid
) from public, anon;
revoke all on function public.akasha_assistant_list_action_proposals(uuid, uuid, uuid, text, integer) from public, anon;
revoke all on function public.akasha_assistant_decide_action_proposal(uuid, uuid, uuid, text, text) from public, anon;
grant execute on function public.akasha_assistant_create_action_proposal(
  uuid, uuid, uuid, uuid, text, text, uuid, text, text, text, jsonb, jsonb, jsonb, timestamptz, uuid
) to authenticated;
grant execute on function public.akasha_assistant_list_action_proposals(uuid, uuid, uuid, text, integer) to authenticated;
grant execute on function public.akasha_assistant_decide_action_proposal(uuid, uuid, uuid, text, text) to authenticated;

comment on table app_private.akasha_assistant_action_proposals is
  'Durable admin-approved AI action proposals; independent from conversation retention. Does not itself execute business commands.';
comment on table app_private.akasha_assistant_action_audit is
  'Append-only audit trail for creation, decisions, and eventual execution of Akasha Assistant action proposals.';
