-- ============================================================================
-- 04_write_guard.sql — "view only" that the database actually enforces
--
-- REWRITTEN. The first draft of this file was unsafe to run on a project
-- that already has 03_auth.sql installed, which the live project does:
--
--   * it dropped each table's _read policy (scoped: agrima_can_table(t,false))
--     and replaced it with agrima_is_member() — that WIDENS reads, every
--     active account could read all 13 tables instead of only the tables its
--     screens cover;
--   * it added _write_ins / _write_upd / _write_del guarded by
--     agrima_can_write() — "any active non-viewer may write" — which WIDENS
--     writes to every table for every editor, and it never dropped 03's
--     scoped _insert / _update / _delete policies, so the two sets combine
--     with OR and the wider rule wins;
--   * its role test `role <> 'viewer'` can never be true: agrima_profiles
--     carries check (role in ('admin','user')), so a viewer row cannot exist;
--   * nothing in it stops a duplicate import.
--
-- WHAT THIS VERSION DOES — narrowing only, no widening anywhere:
--
--   1. re-creates the per-table policies exactly as 03_auth.sql defines them,
--      so every account keeps the read and write rights its screens give it
--      (on the live project this changes nothing; on a project that only ran
--      02_rls.sql it replaces the blanket rule with the scoped one);
--   2. drops any leftover blanket policy named <table>_member_all (removing
--      it can only narrow);
--   3. gives agrima_can_table() one more rule: an account whose permission
--      list carries the marker "viewer" may read what its screens allow and
--      may not write anything. The admin keeps full access even if the marker
--      sits on his own row, so he cannot lock himself out.
--
-- THE ONE BEHAVIOUR CHANGE: any account that carries "viewer" in its
-- permissions list becomes read-only in the database. On the live project
-- that is the account "ahmed" (permissions: dashboard, inventory, issuedocs,
-- reservations, production, monthly-loading, reports, viewer). Until this
-- runs, "viewer" means nothing to the app or the database — nothing in js/
-- reads it — so that account can still record permits and transactions
-- through the screens it has. If he is meant to record, remove the "viewer"
-- marker from his account BEFORE running this file, or run it with the two
-- marked lines left out.
--
-- WHAT THIS FILE DELIBERATELY DOES NOT TOUCH
--   * agrima_profiles: still self-row-or-admin read, still written only
--     through the admin functions;
--   * the screen -> table map agrima_perm_map;
--   * the admin bypass, the audit-write allowance for every member, the anon
--     revokes, and the table grants;
--   * no rows are read, written or deleted anywhere.
--
-- HOW TO RUN: Supabase dashboard -> SQL Editor -> New query -> paste the
-- whole file -> Run. Safe to run twice.
--
-- HOW TO CONFIRM: the select at the bottom lists every agrima_ policy. Each
-- of the 13 data tables must show exactly _read, _insert, _update, _delete
-- and no _member_all.
-- ============================================================================

-- 1) the decision function, with the viewer rule --------------------------
create or replace function public.agrima_can_table(p_tbl text, p_write boolean default false)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
 select
   public.agrima_is_admin()
   or (
     /* every member may record what they did in the activity log */
     p_write
     and regexp_replace(p_tbl, '^agrima_', '') = 'audit'
     and public.agrima_is_member()
   )
   or exists (
     select 1
     from public.agrima_profiles p
     join public.agrima_perm_map m on m.tbl = regexp_replace(p_tbl, '^agrima_', '')
     where p.user_id = (select auth.uid())
       and p.active = true
       /* a viewer reads, never writes */
       and not (p_write and coalesce(p.permissions, '[]'::jsonb) @> '["viewer"]'::jsonb)
       and p.permissions ? m.route
       and (case when p_write then m.can_write else m.can_read end)
   )
$$;

revoke all on function public.agrima_can_table(text, boolean) from public, anon;
grant execute on function public.agrima_can_table(text, boolean) to authenticated;

-- 2) the same scoped policies 03_auth.sql installs, re-asserted ------------
--    (identical definitions: this is a no-op on the live project)
do $$
declare s text;
declare t text;
begin
 foreach s in array array[
 'products','transactions','rolls','reels','permits','customers','suppliers',
 'purchases','receives','supreturns','qualityissues','audit','settings'
 ] loop
 t := 'agrima_' || s;
 execute format('alter table public.%I enable row level security', t);

 execute format('drop policy if exists %I on public.%I', t || '_member_all', t);
 execute format('drop policy if exists %I on public.%I', t || '_read', t);
 execute format('drop policy if exists %I on public.%I', t || '_insert', t);
 execute format('drop policy if exists %I on public.%I', t || '_update', t);
 execute format('drop policy if exists %I on public.%I', t || '_delete', t);

 execute format(
 'create policy %I on public.%I for select
 using (public.agrima_can_table(%L, false))', t || '_read', t, s);
 execute format(
 'create policy %I on public.%I for insert
 with check (public.agrima_can_table(%L, true))', t || '_insert', t, s);
 execute format(
 'create policy %I on public.%I for update
 using (public.agrima_can_table(%L, true))
 with check (public.agrima_can_table(%L, true))', t || '_update', t, s, s);
 execute format(
 'create policy %I on public.%I for delete
 using (public.agrima_can_table(%L, true))', t || '_delete', t, s);

 execute format('revoke all on table public.%I from anon', t);
 execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
 end loop;
end $$;

-- 3) confirm: one _read, one _insert, one _update, one _delete per table,
--    and no _member_all left anywhere
select tablename, policyname, cmd
from pg_policies
where schemaname = 'public' and tablename like 'agrima\_%'
order by tablename, policyname;

-- 4) rollback, if it ever has to be undone
-- create or replace function public.agrima_can_table(p_tbl text, p_write boolean default false)
-- returns boolean language sql stable security definer set search_path = public as $$
--  select public.agrima_is_admin()
--   or (p_write and regexp_replace(p_tbl, '^agrima_', '') = 'audit' and public.agrima_is_member())
--   or exists (select 1 from public.agrima_profiles p
--    join public.agrima_perm_map m on m.tbl = regexp_replace(p_tbl, '^agrima_', '')
--    where p.user_id = (select auth.uid()) and p.active = true
--      and p.permissions ? m.route
--      and (case when p_write then m.can_write else m.can_read end))
-- $$;
