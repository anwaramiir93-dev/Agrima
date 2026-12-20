/* =========================================================================
   Agrima — 02_rls.sql (cloud sync v1)
   -------------------------------------------------------------------------
   Row Level Security on every table. One rule, applied everywhere:

     - anonymous requests (no signed-in user) get nothing: no policy exists
       for the `anon` role, and its table privileges are revoked below;
     - a signed-in user with an ACTIVE profile row gets the whole workspace,
       because the app is one shared factory workspace, not per-person data;
     - a signed-in user whose profile is inactive gets nothing at all.

   Safe to re-run: functions and policies are replaced, no data is touched.
   ========================================================================= */

-- 1) the one helper -------------------------------------------------------
-- SECURITY DEFINER so the policy can read agrima_profiles without recursing
-- through that table's own RLS.
create or replace function public.agrima_is_member()
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.agrima_profiles
    where user_id = (select auth.uid()) and active = true
  )
$$;

revoke all on function public.agrima_is_member() from public, anon;
grant execute on function public.agrima_is_member() to authenticated;

-- 2) profiles -------------------------------------------------------------
alter table public.agrima_profiles enable row level security;

drop policy if exists agrima_profiles_self_select on public.agrima_profiles;
create policy agrima_profiles_self_select on public.agrima_profiles
  for select using (user_id = (select auth.uid()));

drop policy if exists agrima_profiles_member_select on public.agrima_profiles;
create policy agrima_profiles_member_select on public.agrima_profiles
  for select using (public.agrima_is_member());

-- no insert / update / delete policy for signed-in users: profiles are
-- created by the auth trigger and changed only from the SQL editor or the
-- service role.

-- 3) every sync table: active members only --------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'agrima_products','agrima_transactions','agrima_rolls','agrima_reels',
    'agrima_permits','agrima_customers','agrima_suppliers','agrima_purchases',
    'agrima_receives','agrima_supreturns','agrima_qualityissues','agrima_audit',
    'agrima_settings'
  ] loop
    execute format('alter table public.%I enable row level security', t);

    execute format('drop policy if exists %I on public.%I', t || '_member_all', t);
    execute format(
      'create policy %I on public.%I for all
         using (public.agrima_is_member())
         with check (public.agrima_is_member())', t || '_member_all', t);

    -- hard privileges: signed-in members may work, anonymous may not even ask
    execute format('revoke all on table public.%I from anon', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
  end loop;
end $$;

revoke all on table public.agrima_profiles from anon;
grant select on table public.agrima_profiles to authenticated;

-- 4) notes ----------------------------------------------------------------
-- • The publishable/anon key is public by design: it identifies the app and
--   opens nothing without a signed-in user, and RLS decides everything.
-- • The secret/service-role key is never used by the browser and is never
--   written into any file in this repository.
-- • Self sign-up stays enabled so the owner can create his own account on
--   any device; only the first account becomes active (see 01_schema.sql),
--   so a stranger who signs up afterwards reads and writes nothing.
