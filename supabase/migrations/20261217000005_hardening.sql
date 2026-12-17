-- =====================================================================
-- 0005 · Hardening after the first Supabase security-advisor run
-- =====================================================================

-- Pin search_path on the remaining functions.
alter function public.set_updated_at() set search_path = '';
alter function public.is_valid_gtin(text) set search_path = '';
alter function public.norm_text(text) set search_path = '';
alter function public.audit_immutable() set search_path = '';

-- Trigger functions are never meant to be called through the API.
-- (Triggers keep firing: trigger execution does not check EXECUTE.)
revoke execute on function
  public.audit_row(), public.guard_profile_role(), public.guard_submission(),
  public.handle_new_user(), public.sync_verification_queue(),
  public.audit_immutable(), public.set_updated_at()
from public, anon, authenticated;

-- Intentionally still callable (each is safe by construction):
--   current_app_role / is_admin / is_staff  – used inside RLS policies; only
--     reveal the caller's own role.
--   publish_submission / reject_submission / admin_dashboard_stats – signed-in
--     only, and each checks is_admin() before doing anything.
-- rate_limits has RLS and no policies on purpose: service role only.
