-- Cover every Akasha Assistant foreign key with an index while preserving the message timeline access path.

DROP INDEX IF EXISTS app_private.akasha_assistant_message_timeline_idx;

CREATE INDEX IF NOT EXISTS akasha_assistant_message_conversation_fk_idx
  ON app_private.akasha_assistant_messages
  (conversation_id, usaha_id, owner_admin_id, created_at DESC, message_id DESC);

CREATE INDEX IF NOT EXISTS akasha_assistant_settings_updated_by_admin_fk_idx
  ON app_private.akasha_assistant_settings (updated_by_admin_id);

CREATE INDEX IF NOT EXISTS akasha_assistant_usage_conversation_fk_idx
  ON app_private.akasha_assistant_usage (conversation_id, usaha_id, owner_admin_id)
  WHERE conversation_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS akasha_assistant_usage_membership_fk_idx
  ON app_private.akasha_assistant_usage (usaha_id, owner_admin_id);
