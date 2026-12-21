-- =============================================================================
-- 05_counts.sql — عدّ سريع لصفوف الجداول الأربعة الكبيرة، بصلاحيات كل حساب
-- -----------------------------------------------------------------------------
-- العدّ العادي عبر PostgREST يمرّ على سياسة RLS لكل صف، فيتجاوز مهلة البيان على
-- الجداول الكبيرة (الحركات، البكر). هذه الدالة SECURITY DEFINER تتجاوز RLS للعدّ
-- فقط، فلا تُرجع أي صف ولا أي بيانات، بل أعدادًا.
--
-- الصلاحية ليست ثمنًا للعدّ: قبل عدّ كل جدول تسأل الدالة نفس الحكم الذي تستخدمه
-- سياسات الصفوف، agrima_can_table(الجدول, false) — أي خريطة الشاشات
-- agrima_perm_map وبيانات الحساب نفسه. الجدول الذي لا يملك الحساب حقّ قراءته
-- يرجع null (لا ينطبق) ولا يُعدّ أصلًا، فلا يتعلّم حسابٌ محجوب عن شاشة مجموع
-- جدولٍ لا يحقّ له رؤيته.
--
-- شغّلها مرة واحدة في SQL Editor. آمنة للتشغيل مرتين.
-- =============================================================================

create or replace function public.agrima_counts()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'transactions', case when public.agrima_can_table('transactions', false)
      then (select count(*) from public.agrima_transactions where deleted = false) end,
    'products', case when public.agrima_can_table('products', false)
      then (select count(*) from public.agrima_products where deleted = false) end,
    'rolls', case when public.agrima_can_table('rolls', false)
      then (select count(*) from public.agrima_rolls where deleted = false) end,
    'reels', case when public.agrima_can_table('reels', false)
      then (select count(*) from public.agrima_reels where deleted = false) end
  )
$$;

-- لا شيء للزائر غير المسجّل، والمستخدم المسجّل فقط يستطيع النداء.
revoke all on function public.agrima_counts() from public, anon;
grant execute on function public.agrima_counts() to authenticated;

-- للتحقق بعد التشغيل: يجب أن ترى أربعة مفاتيح، وبعضها null لحساب محجوب.
-- select public.agrima_counts();
