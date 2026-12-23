-- Permanently remove an admin chat session and its messages while retaining
-- aggregate model-usage records and independently persisted action proposals.
CREATE OR REPLACE FUNCTION public.akasha_assistant_delete_conversation(
  p_auth_user_id uuid,
  p_usaha_id uuid,
  p_conversation_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_admin_id uuid;
  v_conversation_id uuid;
BEGIN
  v_admin_id := app_private.akasha_assistant_require_admin(p_auth_user_id, p_usaha_id);

  IF p_conversation_id IS NULL THEN
    RAISE EXCEPTION 'CONVERSATION_ID_INVALID' USING ERRCODE = '22023';
  END IF;

  SELECT c.conversation_id
  INTO v_conversation_id
  FROM app_private.akasha_assistant_conversations c
  WHERE c.conversation_id = p_conversation_id
    AND c.usaha_id = p_usaha_id
    AND c.owner_admin_id = v_admin_id
    AND c.status = 'active'
  FOR UPDATE;

  IF v_conversation_id IS NULL THEN
    RAISE EXCEPTION 'AKASHA_ASSISTANT_CONVERSATION_NOT_FOUND'
      USING ERRCODE = '42501';
  END IF;

  -- Usage is retained for cost/accounting observability but detached from the
  -- deleted conversation. Proposals are independently persisted workflows.
  UPDATE app_private.akasha_assistant_usage
  SET conversation_id = NULL
  WHERE conversation_id = v_conversation_id
    AND usaha_id = p_usaha_id
    AND owner_admin_id = v_admin_id;

  UPDATE app_private.akasha_assistant_action_proposals
  SET conversation_id = NULL
  WHERE conversation_id = v_conversation_id
    AND usaha_id = p_usaha_id
    AND created_by_admin_id = v_admin_id;

  DELETE FROM app_private.akasha_assistant_conversations c
  WHERE c.conversation_id = v_conversation_id
    AND c.usaha_id = p_usaha_id
    AND c.owner_admin_id = v_admin_id;

  RETURN jsonb_build_object(
    'conversation_id', v_conversation_id,
    'deleted', true
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.akasha_assistant_delete_conversation(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.akasha_assistant_delete_conversation(uuid, uuid, uuid)
  TO service_role;

COMMENT ON FUNCTION public.akasha_assistant_delete_conversation(uuid, uuid, uuid) IS
  'Permanently deletes one admin-owned assistant conversation and messages; retains and detaches usage metrics and independently persisted proposals.';
