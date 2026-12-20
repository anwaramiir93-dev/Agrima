-- ============================================================================
-- 04_write_guard.sql — "view only" that the database actually enforces
--
-- WHAT THIS CHANGES
--   Until now every active member could read AND write every data table:
--   one policy per table, for all operations, granted to any member. The
--   screens hid the buttons, but the API would accept a write from any
--   signed-in account.
--
--   This file adds one function that answers "may this account write" and
--   splits each data table's single policy into a read policy for members
--   and write policies for writers. An account marked as a viewer — either
--   role 'viewer' or the marker "viewer" in its permissions list — keeps
--   reading everything and loses every write.
--
--   Tables covered: products, transactions, rolls, reels, permits,
--   customers, suppliers, purchases, receives, supreturns, qualityissues,
--   audit, settings.
--   Tables not covered on purpose: agrima_profiles (no write policy exists
--   for signed-in users at all — accounts are changed only through the
--   admin functions, which already check the admin role), and the auth
--   schema, which is Supabase's own.
--
-- HOW TO RUN IT
--   Supabase dashboard → SQL Editor → New query → paste this whole file →
--   Run. It is safe to run twice.
--
-- HOW TO CONFIRM IT WORKED
--   Run the verification query at the bottom. Every data table must show
--   one *_read policy and three *_write policies, and none must show
--   *_member_all.
-- ============================================================================

create or replace function public.agrima_can_write()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.agrima_profiles
    where user_id = (select auth.uid())
      and active = true
      and coalesce(role, 'user') <> 'viewer'
      and not (coalesce(permissions, '[]'::jsonb) @> '["viewer"]'::jsonb)
  )
$$;

revoke all on function public.agrima_can_write() from public, anon;
grant execute on function public.agrima_can_write() to authenticated;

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

    -- the old blanket policy goes
    execute format('drop policy if exists %I on public.%I', t || '_member_all', t);

    -- read: any active member
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format(
      'create policy %I on public.%I for select
         using (public.agrima_is_member())', t || '_read', t);

    -- write: only accounts that may write
    execute format('drop policy if exists %I on public.%I', t || '_write_ins', t);
    execute format(
      'create policy %I on public.%I for insert
         with check (public.agrima_can_write())', t || '_write_ins', t);

    execute format('drop policy if exists %I on public.%I', t || '_write_upd', t);
    execute format(
      'create policy %I on public.%I for update
         using (public.agrima_can_write())
         with check (public.agrima_can_write())', t || '_write_upd', t);

    execute format('drop policy if exists %I on public.%I', t || '_write_del', t);
    execute format(
      'create policy %I on public.%I for delete
         using (public.agrima_can_write())', t || '_write_del', t);

    -- hard privileges stay as they are: authenticated may ask, anon may not
    execute format('revoke all on table public.%I from anon', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
  end loop;
end $$;

-- verification: every data table should show one *_read and three *_write
-- policies, and no *_member_all
select tablename, policyname, cmd
from pg_policies
where schemaname = 'public' and tablename like 'agrima\_%'
order by tablename, policyname;
