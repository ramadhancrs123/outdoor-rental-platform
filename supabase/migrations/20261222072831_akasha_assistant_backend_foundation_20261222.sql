-- Akasha Assistant backend foundation: tenant-scoped settings, conversations and usage.
-- Provider secrets remain in Edge Function Secrets; only the selected provider/model is stored here.

CREATE TABLE app_private.akasha_assistant_settings (
  usaha_id uuid PRIMARY KEY REFERENCES public.usaha (usaha_id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('gemini', 'openrouter', 'tokenkoding')),
  model_id text NOT NULL CHECK (length(btrim(model_id)) BETWEEN 1 AND 180),
  updated_by_admin_id uuid NOT NULL REFERENCES public.akun_admin (akun_admin_id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app_private.akasha_assistant_conversations (
  conversation_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usaha_id uuid NOT NULL,
  owner_admin_id uuid NOT NULL,
  mode text NOT NULL DEFAULT 'assistant'
    CHECK (mode IN ('assistant', 'consultation', 'agent')),
  title text NOT NULL DEFAULT 'Percakapan baru'
    CHECK (length(title) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_message_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT akasha_assistant_conversation_membership_fk
    FOREIGN KEY (usaha_id, owner_admin_id)
    REFERENCES public.keanggotaan_usaha (usaha_id, akun_admin_id)
    ON DELETE RESTRICT,
  CONSTRAINT akasha_assistant_conversation_tenant_identity_unique
    UNIQUE (conversation_id, usaha_id, owner_admin_id)
);

CREATE INDEX akasha_assistant_conversation_owner_recent_idx
  ON app_private.akasha_assistant_conversations
  (usaha_id, owner_admin_id, updated_at DESC)
  WHERE status = 'active';

CREATE TABLE app_private.akasha_assistant_messages (
  message_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  usaha_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  owner_admin_id uuid NOT NULL,
  request_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL CHECK (length(content) BETWEEN 1 AND 20000),
  provider text CHECK (provider IS NULL OR provider IN ('gemini', 'openrouter', 'tokenkoding')),
  model_id text CHECK (model_id IS NULL OR length(model_id) <= 180),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT akasha_assistant_message_conversation_fk
    FOREIGN KEY (conversation_id, usaha_id, owner_admin_id)
    REFERENCES app_private.akasha_assistant_conversations
      (conversation_id, usaha_id, owner_admin_id)
    ON DELETE CASCADE,
  CONSTRAINT akasha_assistant_message_request_role_unique
    UNIQUE (usaha_id, request_id, role)
);

CREATE INDEX akasha_assistant_message_timeline_idx
  ON app_private.akasha_assistant_messages
  (conversation_id, created_at DESC, message_id DESC);

CREATE TABLE app_private.akasha_assistant_usage (
  usage_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL UNIQUE,
  usaha_id uuid NOT NULL,
  owner_admin_id uuid NOT NULL,
  conversation_id uuid,
  provider text NOT NULL CHECK (provider IN ('gemini', 'openrouter', 'tokenkoding')),
  model_id text NOT NULL CHECK (length(model_id) BETWEEN 1 AND 180),
  status text NOT NULL CHECK (status IN ('succeeded', 'failed')),
  tool_call_count integer NOT NULL DEFAULT 0 CHECK (tool_call_count >= 0),
  input_tokens integer CHECK (input_tokens IS NULL OR input_tokens >= 0),
  output_tokens integer CHECK (output_tokens IS NULL OR output_tokens >= 0),
  total_tokens integer CHECK (total_tokens IS NULL OR total_tokens >= 0),
  reported_cost numeric(18, 10) CHECK (reported_cost IS NULL OR reported_cost >= 0),
  cost_currency text CHECK (cost_currency IS NULL OR cost_currency IN ('USD', 'IDR')),
  latency_ms integer CHECK (latency_ms IS NULL OR latency_ms >= 0),
  provider_request_id text CHECK (provider_request_id IS NULL OR length(provider_request_id) <= 180),
  error_code text CHECK (error_code IS NULL OR length(error_code) <= 80),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT akasha_assistant_usage_membership_fk
    FOREIGN KEY (usaha_id, owner_admin_id)
    REFERENCES public.keanggotaan_usaha (usaha_id, akun_admin_id)
    ON DELETE RESTRICT,
  CONSTRAINT akasha_assistant_usage_conversation_fk
    FOREIGN KEY (conversation_id, usaha_id, owner_admin_id)
    REFERENCES app_private.akasha_assistant_conversations
      (conversation_id, usaha_id, owner_admin_id)
    ON DELETE RESTRICT
);

CREATE INDEX akasha_assistant_usage_tenant_recent_idx
  ON app_private.akasha_assistant_usage (usaha_id, created_at DESC);

CREATE INDEX akasha_assistant_usage_admin_recent_idx
  ON app_private.akasha_assistant_usage (owner_admin_id, created_at DESC);

ALTER TABLE app_private.akasha_assistant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.akasha_assistant_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.akasha_assistant_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_private.akasha_assistant_usage ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  app_private.akasha_assistant_settings,
  app_private.akasha_assistant_conversations,
  app_private.akasha_assistant_messages,
  app_private.akasha_assistant_usage
FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.akasha_assistant_require_admin(
  p_auth_user_id uuid,
  p_usaha_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_admin_id uuid;
BEGIN
  IF p_auth_user_id IS NULL OR p_usaha_id IS NULL THEN
    RAISE EXCEPTION 'AUTHENTICATION_REQUIRED' USING ERRCODE = '28000';
  END IF;

  SELECT aa.akun_admin_id
  INTO v_admin_id
  FROM public.akun_admin aa
  JOIN public.keanggotaan_usaha ku
    ON ku.akun_admin_id = aa.akun_admin_id
   AND ku.usaha_id = p_usaha_id
   AND ku.status = 'active'
   AND ku.revoked_at IS NULL
  JOIN public.usaha u
    ON u.usaha_id = ku.usaha_id
   AND u.status = 'active'
  WHERE aa.auth_user_id = p_auth_user_id
    AND aa.status = 'active'
    AND aa.role = 'super_admin'
  LIMIT 1;

  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'AKASHA_ASSISTANT_ADMIN_ACCESS_REQUIRED'
      USING ERRCODE = '42501';
  END IF;

  RETURN v_admin_id;
END;
$function$;

REVOKE ALL ON FUNCTION app_private.akasha_assistant_require_admin(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.akasha_assistant_get_settings(
  p_auth_user_id uuid,
  p_usaha_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_admin_id uuid;
  v_provider text;
  v_model_id text;
  v_updated_at timestamptz;
BEGIN
  v_admin_id := app_private.akasha_assistant_require_admin(p_auth_user_id, p_usaha_id);

  SELECT s.provider, s.model_id, s.updated_at
  INTO v_provider, v_model_id, v_updated_at
  FROM app_private.akasha_assistant_settings s
  WHERE s.usaha_id = p_usaha_id;

  RETURN jsonb_build_object(
    'usaha_id', p_usaha_id,
    'provider', v_provider,
    'model_id', v_model_id,
    'updated_at', v_updated_at
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.akasha_assistant_set_settings(
  p_auth_user_id uuid,
  p_usaha_id uuid,
  p_provider text,
  p_model_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_admin_id uuid;
  v_result app_private.akasha_assistant_settings;
BEGIN
  v_admin_id := app_private.akasha_assistant_require_admin(p_auth_user_id, p_usaha_id);

  IF p_provider IS NULL OR p_provider NOT IN ('gemini', 'openrouter') THEN
    RAISE EXCEPTION 'AKASHA_ASSISTANT_PROVIDER_NOT_SUPPORTED'
      USING ERRCODE = '22023';
  END IF;

  IF p_model_id IS NULL OR length(btrim(p_model_id)) NOT BETWEEN 1 AND 180 THEN
    RAISE EXCEPTION 'AKASHA_ASSISTANT_MODEL_INVALID'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO app_private.akasha_assistant_settings (
    usaha_id, provider, model_id, updated_by_admin_id, updated_at
  )
  VALUES (
    p_usaha_id, p_provider, btrim(p_model_id), v_admin_id, now()
  )
  ON CONFLICT (usaha_id) DO UPDATE
  SET provider = EXCLUDED.provider,
      model_id = EXCLUDED.model_id,
      updated_by_admin_id = EXCLUDED.updated_by_admin_id,
      updated_at = now()
  RETURNING * INTO v_result;

  RETURN jsonb_build_object(
    'usaha_id', v_result.usaha_id,
    'provider', v_result.provider,
    'model_id', v_result.model_id,
    'updated_at', v_result.updated_at
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.akasha_assistant_open_conversation(
  p_auth_user_id uuid,
  p_usaha_id uuid,
  p_conversation_id uuid DEFAULT NULL,
  p_mode text DEFAULT 'assistant',
  p_title text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_admin_id uuid;
  v_result app_private.akasha_assistant_conversations;
BEGIN
  v_admin_id := app_private.akasha_assistant_require_admin(p_auth_user_id, p_usaha_id);

  IF p_mode IS NULL OR p_mode NOT IN ('assistant', 'consultation', 'agent') THEN
    RAISE EXCEPTION 'AKASHA_ASSISTANT_MODE_INVALID' USING ERRCODE = '22023';
  END IF;

  IF p_conversation_id IS NOT NULL THEN
    SELECT c.*
    INTO v_result
    FROM app_private.akasha_assistant_conversations c
    WHERE c.conversation_id = p_conversation_id
      AND c.usaha_id = p_usaha_id
      AND c.owner_admin_id = v_admin_id
      AND c.status = 'active'
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'AKASHA_ASSISTANT_CONVERSATION_NOT_FOUND'
        USING ERRCODE = '42501';
    END IF;

    RETURN jsonb_build_object(
      'conversation_id', v_result.conversation_id,
      'usaha_id', v_result.usaha_id,
      'mode', v_result.mode,
      'title', v_result.title,
      'status', v_result.status,
      'created_at', v_result.created_at,
      'updated_at', v_result.updated_at
    );
  END IF;

  INSERT INTO app_private.akasha_assistant_conversations (
    usaha_id, owner_admin_id, mode, title
  )
  VALUES (
    p_usaha_id,
    v_admin_id,
    p_mode,
    left(coalesce(nullif(btrim(p_title), ''), 'Percakapan baru'), 120)
  )
  RETURNING * INTO v_result;

  RETURN jsonb_build_object(
    'conversation_id', v_result.conversation_id,
    'usaha_id', v_result.usaha_id,
    'mode', v_result.mode,
    'title', v_result.title,
    'status', v_result.status,
    'created_at', v_result.created_at,
    'updated_at', v_result.updated_at
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.akasha_assistant_list_conversations(
  p_auth_user_id uuid,
  p_usaha_id uuid,
  p_limit integer DEFAULT 30
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_admin_id uuid;
  v_result jsonb;
BEGIN
  v_admin_id := app_private.akasha_assistant_require_admin(p_auth_user_id, p_usaha_id);

  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 50 THEN
    RAISE EXCEPTION 'AKASHA_ASSISTANT_LIMIT_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.updated_at DESC), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT c.conversation_id, c.mode, c.title, c.status,
           c.created_at, c.updated_at, c.last_message_at
    FROM app_private.akasha_assistant_conversations c
    WHERE c.usaha_id = p_usaha_id
      AND c.owner_admin_id = v_admin_id
      AND c.status = 'active'
    ORDER BY c.updated_at DESC
    LIMIT p_limit
  ) q;

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.akasha_assistant_list_messages(
  p_auth_user_id uuid,
  p_usaha_id uuid,
  p_conversation_id uuid,
  p_limit integer DEFAULT 24
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_admin_id uuid;
  v_result jsonb;
BEGIN
  v_admin_id := app_private.akasha_assistant_require_admin(p_auth_user_id, p_usaha_id);

  IF p_conversation_id IS NULL OR p_limit IS NULL OR p_limit < 1 OR p_limit > 40 THEN
    RAISE EXCEPTION 'AKASHA_ASSISTANT_MESSAGE_QUERY_INVALID'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM app_private.akasha_assistant_conversations c
    WHERE c.conversation_id = p_conversation_id
      AND c.usaha_id = p_usaha_id
      AND c.owner_admin_id = v_admin_id
      AND c.status = 'active'
  ) THEN
    RAISE EXCEPTION 'AKASHA_ASSISTANT_CONVERSATION_NOT_FOUND'
      USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(
    jsonb_agg(to_jsonb(q) ORDER BY q.created_at ASC, q.message_id ASC),
    '[]'::jsonb
  )
  INTO v_result
  FROM (
    SELECT m.message_id, m.role, m.content, m.provider, m.model_id, m.created_at
    FROM app_private.akasha_assistant_messages m
    WHERE m.conversation_id = p_conversation_id
      AND m.usaha_id = p_usaha_id
      AND m.owner_admin_id = v_admin_id
    ORDER BY m.created_at DESC, m.message_id DESC
    LIMIT p_limit
  ) q;

  RETURN v_result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.akasha_assistant_save_message(
  p_auth_user_id uuid,
  p_usaha_id uuid,
  p_conversation_id uuid,
  p_request_id uuid,
  p_role text,
  p_content text,
  p_provider text DEFAULT NULL,
  p_model_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_admin_id uuid;
  v_message app_private.akasha_assistant_messages;
BEGIN
  v_admin_id := app_private.akasha_assistant_require_admin(p_auth_user_id, p_usaha_id);

  IF p_request_id IS NULL
     OR p_conversation_id IS NULL
     OR p_role IS NULL
     OR p_role NOT IN ('user', 'assistant')
     OR p_content IS NULL
     OR length(btrim(p_content)) < 1
     OR length(p_content) > 20000 THEN
    RAISE EXCEPTION 'AKASHA_ASSISTANT_MESSAGE_INVALID' USING ERRCODE = '22023';
  END IF;

  IF p_role = 'assistant' AND (
    p_provider IS NULL
    OR p_provider NOT IN ('gemini', 'openrouter')
    OR p_model_id IS NULL
    OR length(p_model_id) > 180
  ) THEN
    RAISE EXCEPTION 'AKASHA_ASSISTANT_PROVIDER_METADATA_INVALID'
      USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM app_private.akasha_assistant_conversations c
    WHERE c.conversation_id = p_conversation_id
      AND c.usaha_id = p_usaha_id
      AND c.owner_admin_id = v_admin_id
      AND c.status = 'active'
  ) THEN
    RAISE EXCEPTION 'AKASHA_ASSISTANT_CONVERSATION_NOT_FOUND'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO app_private.akasha_assistant_messages (
    usaha_id, conversation_id, owner_admin_id, request_id, role,
    content, provider, model_id
  )
  VALUES (
    p_usaha_id, p_conversation_id, v_admin_id, p_request_id, p_role,
    p_content, CASE WHEN p_role = 'assistant' THEN p_provider ELSE NULL END,
    CASE WHEN p_role = 'assistant' THEN p_model_id ELSE NULL END
  )
  ON CONFLICT (usaha_id, request_id, role) DO NOTHING
  RETURNING * INTO v_message;

  IF v_message.message_id IS NULL THEN
    SELECT m.*
    INTO v_message
    FROM app_private.akasha_assistant_messages m
    WHERE m.usaha_id = p_usaha_id
      AND m.request_id = p_request_id
      AND m.role = p_role
      AND m.conversation_id = p_conversation_id
      AND m.owner_admin_id = v_admin_id;
  END IF;

  IF v_message.message_id IS NULL THEN
    RAISE EXCEPTION 'AKASHA_ASSISTANT_MESSAGE_IDEMPOTENCY_CONFLICT'
      USING ERRCODE = '23505';
  END IF;

  UPDATE app_private.akasha_assistant_conversations c
  SET updated_at = now(),
      last_message_at = greatest(c.last_message_at, v_message.created_at),
      title = CASE
        WHEN c.title = 'Percakapan baru' AND p_role = 'user'
          THEN left(regexp_replace(btrim(p_content), '\s+', ' ', 'g'), 120)
        ELSE c.title
      END
  WHERE c.conversation_id = p_conversation_id
    AND c.usaha_id = p_usaha_id
    AND c.owner_admin_id = v_admin_id;

  RETURN jsonb_build_object(
    'message_id', v_message.message_id,
    'conversation_id', v_message.conversation_id,
    'role', v_message.role,
    'content', v_message.content,
    'provider', v_message.provider,
    'model_id', v_message.model_id,
    'created_at', v_message.created_at
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.akasha_assistant_record_usage(
  p_auth_user_id uuid,
  p_usaha_id uuid,
  p_request_id uuid,
  p_conversation_id uuid,
  p_provider text,
  p_model_id text,
  p_status text,
  p_input_tokens integer DEFAULT NULL,
  p_output_tokens integer DEFAULT NULL,
  p_total_tokens integer DEFAULT NULL,
  p_reported_cost numeric DEFAULT NULL,
  p_cost_currency text DEFAULT NULL,
  p_latency_ms integer DEFAULT NULL,
  p_provider_request_id text DEFAULT NULL,
  p_error_code text DEFAULT NULL,
  p_tool_call_count integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_admin_id uuid;
  v_usage app_private.akasha_assistant_usage;
BEGIN
  v_admin_id := app_private.akasha_assistant_require_admin(p_auth_user_id, p_usaha_id);

  IF p_request_id IS NULL
     OR p_provider IS NULL
     OR p_provider NOT IN ('gemini', 'openrouter')
     OR p_model_id IS NULL
     OR length(p_model_id) NOT BETWEEN 1 AND 180
     OR p_status IS NULL
     OR p_status NOT IN ('succeeded', 'failed')
     OR p_tool_call_count IS NULL
     OR p_tool_call_count < 0
     OR (p_input_tokens IS NOT NULL AND p_input_tokens < 0)
     OR (p_output_tokens IS NOT NULL AND p_output_tokens < 0)
     OR (p_total_tokens IS NOT NULL AND p_total_tokens < 0)
     OR (p_reported_cost IS NOT NULL AND p_reported_cost < 0)
     OR (p_latency_ms IS NOT NULL AND p_latency_ms < 0)
     OR (p_cost_currency IS NOT NULL AND p_cost_currency NOT IN ('USD', 'IDR')) THEN
    RAISE EXCEPTION 'AKASHA_ASSISTANT_USAGE_INVALID' USING ERRCODE = '22023';
  END IF;

  IF p_conversation_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM app_private.akasha_assistant_conversations c
    WHERE c.conversation_id = p_conversation_id
      AND c.usaha_id = p_usaha_id
      AND c.owner_admin_id = v_admin_id
  ) THEN
    RAISE EXCEPTION 'AKASHA_ASSISTANT_CONVERSATION_NOT_FOUND'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO app_private.akasha_assistant_usage (
    request_id, usaha_id, owner_admin_id, conversation_id, provider, model_id,
    status, tool_call_count, input_tokens, output_tokens, total_tokens, reported_cost,
    cost_currency, latency_ms, provider_request_id, error_code
  )
  VALUES (
    p_request_id, p_usaha_id, v_admin_id, p_conversation_id, p_provider, p_model_id,
    p_status, p_tool_call_count, p_input_tokens, p_output_tokens, p_total_tokens, p_reported_cost,
    p_cost_currency, p_latency_ms, left(p_provider_request_id, 180), left(p_error_code, 80)
  )
  ON CONFLICT (request_id) DO UPDATE
  SET status = EXCLUDED.status,
      tool_call_count = EXCLUDED.tool_call_count,
      input_tokens = EXCLUDED.input_tokens,
      output_tokens = EXCLUDED.output_tokens,
      total_tokens = EXCLUDED.total_tokens,
      reported_cost = EXCLUDED.reported_cost,
      cost_currency = EXCLUDED.cost_currency,
      latency_ms = EXCLUDED.latency_ms,
      provider_request_id = EXCLUDED.provider_request_id,
      error_code = EXCLUDED.error_code
  WHERE app_private.akasha_assistant_usage.usaha_id = p_usaha_id
    AND app_private.akasha_assistant_usage.owner_admin_id = v_admin_id
    AND app_private.akasha_assistant_usage.conversation_id IS NOT DISTINCT FROM p_conversation_id
    AND app_private.akasha_assistant_usage.provider = p_provider
    AND app_private.akasha_assistant_usage.model_id = p_model_id
  RETURNING * INTO v_usage;

  IF v_usage.usage_id IS NULL THEN
    RAISE EXCEPTION 'AKASHA_ASSISTANT_USAGE_IDEMPOTENCY_CONFLICT'
      USING ERRCODE = '23505';
  END IF;

  RETURN jsonb_build_object(
    'request_id', v_usage.request_id,
    'provider', v_usage.provider,
    'model_id', v_usage.model_id,
    'status', v_usage.status,
    'tool_call_count', v_usage.tool_call_count,
    'input_tokens', v_usage.input_tokens,
    'output_tokens', v_usage.output_tokens,
    'total_tokens', v_usage.total_tokens,
    'reported_cost', v_usage.reported_cost,
    'cost_currency', v_usage.cost_currency,
    'latency_ms', v_usage.latency_ms,
    'created_at', v_usage.created_at
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.akasha_assistant_get_settings(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.akasha_assistant_set_settings(uuid, uuid, text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.akasha_assistant_open_conversation(uuid, uuid, uuid, text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.akasha_assistant_list_conversations(uuid, uuid, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.akasha_assistant_list_messages(uuid, uuid, uuid, integer)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.akasha_assistant_save_message(uuid, uuid, uuid, uuid, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.akasha_assistant_record_usage(uuid, uuid, uuid, uuid, text, text, text, integer, integer, integer, numeric, text, integer, text, text, integer)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.akasha_assistant_get_settings(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.akasha_assistant_set_settings(uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.akasha_assistant_open_conversation(uuid, uuid, uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.akasha_assistant_list_conversations(uuid, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.akasha_assistant_list_messages(uuid, uuid, uuid, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.akasha_assistant_save_message(uuid, uuid, uuid, uuid, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.akasha_assistant_record_usage(uuid, uuid, uuid, uuid, text, text, text, integer, integer, integer, numeric, text, integer, text, text, integer) TO service_role;

COMMENT ON TABLE app_private.akasha_assistant_settings IS
  'Tenant-scoped selected AI provider/model. Never stores provider credentials.';
COMMENT ON TABLE app_private.akasha_assistant_conversations IS
  'Private owner-scoped Akasha Assistant conversations.';
COMMENT ON TABLE app_private.akasha_assistant_messages IS
  'Private conversation messages; messages are not a business audit log.';
COMMENT ON TABLE app_private.akasha_assistant_usage IS
  'Provider usage metadata only; intentionally excludes prompts and completions.';
