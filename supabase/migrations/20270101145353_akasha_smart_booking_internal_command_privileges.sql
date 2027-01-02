-- These routines are internal implementation details. User-facing access
-- remains through the tenant-authorized public RPC wrappers and trigger/cron paths.
REVOKE ALL ON FUNCTION app_private.admin_get_akasha_smart_booking_lock_requirements(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.admin_lock_akasha_smart_booking_units(uuid, integer, jsonb, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.release_akasha_smart_booking_unit_locks(uuid, uuid, text, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.guard_customer_smart_booking_item_change_when_locked() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.release_smart_booking_unit_locks_before_line_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.release_smart_booking_unit_locks_on_schedule_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.release_smart_booking_unit_locks_on_close() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.notify_admin_new_akasha_smart_booking() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.notify_admin_akasha_smart_booking_activity() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.notify_admin_akasha_smart_booking_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.enqueue_akasha_smart_booking_pickup_reminders() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.admin_get_akasha_smart_booking_unit_lock_projection(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.get_akasha_smart_booking_customer_lock_status(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.is_akasha_smart_booking_locked_unit_for_rental(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.transfer_smart_booking_unit_lock_to_rental() FROM PUBLIC, anon, authenticated;
