-- Supabase may grant EXECUTE to API roles through default function privileges.
-- These trigger functions are called only by their table triggers.
begin;
revoke all on function public.guard_client_installment_concept() from public, anon, authenticated;
revoke all on function public.snapshot_payment_installment_concept() from public, anon, authenticated;
commit;
