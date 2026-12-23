-- ============================================================================
-- 07_verify_policies.sql — prove the row rules, account by account
--
-- READ-ONLY. It ends with ROLLBACK: nothing it does survives the run. It
-- creates no account, changes no account, and leaves no row behind.
--
-- It answers two questions in one paste:
--
--   1. WHAT IS INSTALLED — every agrima_ policy in the database, table by
--      table, with the rule each one carries. (PostgREST does not expose
--      pg_policies, so this is the only way to read the live rules; nothing
--      on the API side can show them.)
--
--   2. WHAT EACH ACCOUNT CAN ACTUALLY DO — for every active account it
--      borrows that account's identity, then:
--        * asks agrima_can_table() what it decides for each of the 13 tables,
--        * tries to READ one row of each table as that account,
--        * tries to INSERT one throwaway row into each table as that account.
--      The insert runs inside a block that always rolls itself back, so an
--      "allowed" insert leaves nothing behind and a "denied" one is the
--      database refusing.
--
-- Expected on the live project after 03_auth.sql (and after the rewritten
-- 04_write_guard.sql): admin = read and write everywhere; a scoped account
-- = read/write only on the tables its screens cover; a "viewer" account =
-- read on its screens' tables, write denied everywhere.
--
-- HOW TO RUN: Supabase dashboard -> SQL Editor -> paste the whole file ->
-- Run. Send back the two result grids.
-- ============================================================================

begin;

-- 1) the rules as they are installed --------------------------------------
select tablename, policyname, cmd,
       coalesce(qual, '') as using_rule,
       coalesce(with_check, '') as check_rule
from pg_policies
where schemaname = 'public' and tablename like 'agrima\_%'
order by tablename, policyname;

-- 2) the account-by-account matrix ----------------------------------------
create temp table agrima_probe (
  username text,
  role text,
  permissions jsonb,
  tbl text,
  decide_read boolean,
  decide_write boolean,
  read_probe text,
  write_probe text
) on commit drop;

do $$
declare
  u record;
  t text;
  v_read text;
  v_write text;
  v_tables text[] := array[
    'products','transactions','rolls','reels','permits','customers',
    'suppliers','purchases','receives','supreturns','qualityissues',
    'audit','settings'
  ];
begin
  for u in
    select user_id, username, role, permissions
    from public.agrima_profiles
    where active = true
    order by (role = 'admin') desc, lower(coalesce(username, ''))
  loop
    /* borrow this account's identity: auth.uid() reads this claim */
    perform set_config(
      'request.jwt.claims',
      json_build_object('sub', u.user_id, 'role', 'authenticated')::text,
      true
    );

    foreach t in array v_tables loop
      v_read := 'not tried';
      v_write := 'not tried';

      /* the rules apply to a signed-in role, not to the SQL editor's owner */
      execute 'set local role authenticated';

      begin
        execute format('select case when exists (select 1 from public.%I limit 1) then %L else %L end',
                       'agrima_' || t, 'row visible', 'no row visible')
          into v_read;
      exception when others then
        v_read := 'denied (' || sqlstate || ')';
      end;

      /* settings is keyed by text, not by sid: insert probe skipped there */
      if t <> 'settings' then
        begin
          execute format('insert into public.%I (sid, payload) values (gen_random_uuid(), %L::jsonb)',
                         'agrima_' || t, '{}');
          /* reaching here means the insert was allowed: undo it by raising */
          v_write := 'allowed';
          raise sqlstate 'P0001' using message = 'agrima probe rollback';
        exception
          when sqlstate 'P0001' then
            v_write := 'allowed';
          when others then
            v_write := 'denied (' || sqlstate || ')';
        end;
      else
        begin
          execute 'insert into public.agrima_settings (key, value) values (''__agrima_probe__'', ''{}''::jsonb)';
          v_write := 'allowed';
          raise sqlstate 'P0001' using message = 'agrima probe rollback';
        exception
          when sqlstate 'P0001' then
            v_write := 'allowed';
          when others then
            v_write := 'denied (' || sqlstate || ')';
        end;
      end if;

      execute 'reset role';

      insert into agrima_probe values (
        u.username, u.role, u.permissions, t,
        public.agrima_can_table(t, false),
        public.agrima_can_table(t, true),
        v_read, v_write
      );
    end loop;

    perform set_config('request.jwt.claims', '{}', true);
  end loop;
end $$;

select username, role, tbl, decide_read, decide_write, read_probe, write_probe
from agrima_probe
order by (role = 'admin') desc, username, tbl;

-- 3) nothing is kept -------------------------------------------------------
rollback;
