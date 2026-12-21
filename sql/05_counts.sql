
-- =============================================================================
-- 05_counts.sql — عدّ سريع لصفوف الجداول الأربعة الكبيرة
-- -----------------------------------------------------------------------------
-- العدّ العادي عبر PostgREST يمرّ على سياسة RLS لكل صف، فيتجاوز مهلة البيان
-- على الجداول الكبيرة (الحركات، البكر). هذه الدالة SECURITY DEFINER تتجاوز
-- RLS للعدّ فقط، وتُرجع أعدادًا صحيحة، ولا تُرجع أي صف أو أي بيانات.
-- شغّلها مرة واحدة في SQL Editor، ثم شاشة البيانات تعرض عدًّا كاملًا.
-- =============================================================================

create or replace function public.agrima_counts()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'transactions', (select count(*) from public.agrima_transactions where deleted = false),
    'products',     (select count(*) from public.agrima_products     where deleted = false),
    'rolls',        (select count(*) from public.agrima_rolls        where deleted = false),
    'reels',        (select count(*) from public.agrima_reels        where deleted = false)
  )
$$;

revoke all on function public.agrima_counts() from public;
grant execute on function public.agrima_counts() to authenticated;
