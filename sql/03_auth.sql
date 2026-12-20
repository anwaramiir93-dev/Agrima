/* =========================================================================
   Agrima — 03_auth.sql (accounts, permissions, admin user management)
   -------------------------------------------------------------------------
   What this adds on top of 01_schema.sql / 02_rls.sql:

     - agrima_profiles becomes the account record: username, role, status and
       the list of screens the person may open;
     - agrima_perm_map maps each screen to the tables it needs, and whether it
       needs them for reading or for writing;
     - agrima_can_table(table, write) is the single server-side decision that
       every row policy uses, so permissions are enforced by the database and
       not only by the interface;
     - the admin-only functions that create, list, edit, disable and delete
       accounts. They are SECURITY DEFINER and refuse to run for anyone who is
       not an active admin.

   Accounts are created only from here. There is no public sign-up: the app
   never calls Supabase's signup endpoint.

   Safe to re-run.
   ========================================================================= */

-- 1) profiles: the account record ----------------------------------------
alter table public.agrima_profiles add column if not exists username    text;
alter table public.agrima_profiles add column if not exists role        text not null default 'user';
alter table public.agrima_profiles add column if not exists permissions jsonb not null default '[]'::jsonb;

do $$ begin
  alter table public.agrima_profiles drop constraint if exists agrima_profiles_role_check;
  alter table public.agrima_profiles
    add constraint agrima_profiles_role_check check (role in ('admin', 'user'));
exception when others then null;
end $$;

create unique index if not exists uq_agrima_profiles_username
  on public.agrima_profiles (lower(username)) where username is not null;

-- accounts exist only because an admin made them: the old "first sign-up
-- becomes the owner" trigger is retired
drop trigger if exists trg_agrima_on_auth_user_created on auth.users;
drop function if exists public.agrima_handle_new_user();

-- 2) which screen needs which table --------------------------------------
create table if not exists public.agrima_perm_map (
  route      text not null,
  tbl        text not null,
  can_read   boolean not null default true,
  can_write  boolean not null default false,
  primary key (route, tbl)
);

delete from public.agrima_perm_map;

insert into public.agrima_perm_map (route, tbl, can_read, can_write) values
  -- dashboard: the headline numbers
  ('dashboard', 'products', true, false),
  ('dashboard', 'transactions', true, false),
  ('dashboard', 'permits', true, false),
  -- current balance
  ('inventory', 'products', true, false),
  ('inventory', 'transactions', true, false),
  ('inventory', 'reels', true, false),
  -- issue permits
  ('issuedocs', 'permits', true, true),
  ('issuedocs', 'transactions', true, true),
  ('issuedocs', 'products', true, false),
  ('issuedocs', 'reels', true, false),
  ('issuedocs', 'customers', true, false),
  -- daily reel reservations
  ('reservations', 'permits', true, false),
  ('reservations', 'reels', true, false),
  ('reservations', 'transactions', true, false),
  -- out log
  ('outlog', 'transactions', true, false),
  -- production log
  ('production', 'transactions', true, true),
  ('production', 'products', true, false),
  ('daily-production', 'transactions', true, false),
  ('daily-production', 'reels', true, false),
  ('daily-production-comparison', 'transactions', true, false),
  ('daily-production-comparison', 'permits', true, false),
  ('monthly-production', 'transactions', true, false),
  ('monthly-loading', 'transactions', true, false),
  ('monthly-loading', 'products', true, false),
  -- recording reels and rolls
  ('reels-add', 'reels', true, true),
  ('reels-add', 'rolls', true, true),
  ('rolls', 'rolls', true, true),
  ('rolls', 'reels', true, true),
  ('rolls', 'transactions', true, false),
  ('quality-issues', 'qualityissues', true, true),
  ('quality-issues', 'reels', true, false),
  -- master data
  ('customers', 'customers', true, true),
  ('products', 'products', true, true),
  -- reports read everything, change nothing
  ('reports', 'products', true, false),
  ('reports', 'transactions', true, false),
  ('reports', 'rolls', true, false),
  ('reports', 'reels', true, false),
  ('reports', 'permits', true, false),
  ('reports', 'customers', true, false),
  ('reports', 'suppliers', true, false),
  ('reports', 'purchases', true, false),
  ('reports', 'receives', true, false),
  ('reports', 'supreturns', true, false),
  ('reports', 'qualityissues', true, false),
  ('reports', 'audit', true, false),
  -- import / backup move whole datasets
  ('import', 'products', true, true),
  ('import', 'customers', true, true),
  ('import', 'suppliers', true, true),
  ('import', 'purchases', true, true),
  ('import', 'receives', true, true),
  ('import', 'supreturns', true, true),
  ('import', 'rolls', true, true),
  ('import', 'reels', true, true),
  ('import', 'transactions', true, true),
  ('import', 'permits', true, true),
  ('import', 'qualityissues', true, true),
  ('backup', 'products', true, true),
  ('backup', 'transactions', true, true),
  ('backup', 'rolls', true, true),
  ('backup', 'reels', true, true),
  ('backup', 'permits', true, true),
  ('backup', 'customers', true, true),
  ('backup', 'suppliers', true, true),
  ('backup', 'purchases', true, true),
  ('backup', 'receives', true, true),
  ('backup', 'supreturns', true, true),
  ('backup', 'qualityissues', true, true),
  ('backup', 'settings', true, true),
  ('backup', 'audit', true, true),
  -- the log itself
  ('audit', 'audit', true, true),
  -- system settings
  ('settings', 'settings', true, true)
on conflict (route, tbl) do update
  set can_read = excluded.can_read, can_write = excluded.can_write;

alter table public.agrima_perm_map enable row level security;
drop policy if exists agrima_perm_map_read on public.agrima_perm_map;
create policy agrima_perm_map_read on public.agrima_perm_map
  for select using (public.agrima_is_member());
revoke all on table public.agrima_perm_map from anon;
grant select on table public.agrima_perm_map to authenticated;

-- 3) the decisions -------------------------------------------------------
create or replace function public.agrima_is_admin()
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.agrima_profiles
    where user_id = (select auth.uid()) and active = true and role = 'admin'
  )
$$;

create or replace function public.agrima_can_table(p_tbl text, p_write boolean default false)
returns boolean
language sql stable security definer set search_path = public as $$
  select
    public.agrima_is_admin()
    or (
      /* every signed-in member may record what they did in the log */
      p_write and regexp_replace(p_tbl, '^agrima_', '') = 'audit' and public.agrima_is_member()
    )
    or exists (
      select 1
      from public.agrima_profiles p
      join public.agrima_perm_map m on m.tbl = regexp_replace(p_tbl, '^agrima_', '')
      where p.user_id = (select auth.uid())
        and p.active = true
        and p.permissions ? m.route
        and (case when p_write then m.can_write else m.can_read end)
    )
$$;

/* the client asks this once after sign-in: which tables may I pull, and
   which may I push? Keeps the sync loop honest with the same rules. */
create or replace function public.agrima_my_access()
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'role', coalesce((select role from public.agrima_profiles where user_id = (select auth.uid()) and active), ''),
    'username', coalesce((select username from public.agrima_profiles where user_id = (select auth.uid()) and active), ''),
    'read', coalesce((
      select jsonb_agg(t order by t) from (
        select distinct m.tbl as t from public.agrima_perm_map m
        where public.agrima_can_table(m.tbl, false)
        union select 'audit'
      ) x), '[]'::jsonb),
    'write', coalesce((
      select jsonb_agg(t order by t) from (
        select distinct m.tbl as t from public.agrima_perm_map m
        where public.agrima_can_table(m.tbl, true)
        union select 'audit'
      ) x), '[]'::jsonb)
  )
$$;

revoke all on function public.agrima_is_admin() from public, anon;
revoke all on function public.agrima_can_table(text, boolean) from public, anon;
revoke all on function public.agrima_my_access() from public, anon;
grant execute on function public.agrima_is_admin() to authenticated;
grant execute on function public.agrima_can_table(text, boolean) to authenticated;
grant execute on function public.agrima_my_access() to authenticated;

-- 4) row policies: read needs the read right, every write needs the write
--    right, per table ------------------------------------------------------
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

-- profiles: your own row, or an admin's view of everyone. Writes go through
-- the admin functions below, never through the table.
drop policy if exists agrima_profiles_member_select on public.agrima_profiles;
drop policy if exists agrima_profiles_self_select on public.agrima_profiles;
drop policy if exists agrima_profiles_read on public.agrima_profiles;
create policy agrima_profiles_read on public.agrima_profiles
  for select using (user_id = (select auth.uid()) or public.agrima_is_admin());

revoke all on table public.agrima_profiles from anon;
grant select on table public.agrima_profiles to authenticated;

-- 5) admin-only account management ---------------------------------------
-- one place that creates the auth user row, used by both the bootstrap and
-- the admin's "add user". The token columns must be empty strings, not NULL,
-- and the identity row is what the sign-in endpoint reads.
create or replace function public.agrima_create_auth_user(
  p_username  text,
  p_password  text,
  p_full_name text default ''
) returns uuid
language plpgsql security definer set search_path = public, auth, extensions as $$
declare
  v_id    uuid := gen_random_uuid();
  v_user  text := lower(btrim(coalesce(p_username, '')));
  v_email text;
begin
  if v_user = '' then raise exception 'username is required'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'password must be at least 6 characters'; end if;
  v_email := v_user || '@agrima.local';

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
    is_super_admin, is_sso_user, is_anonymous,
    confirmation_token, recovery_token, email_change_token_new, email_change
  ) values (
    '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
    v_email, extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    now(), now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('username', v_user, 'full_name', coalesce(p_full_name, '')),
    false, false, false,
    '', '', '', ''
  );

  insert into auth.identities (id, user_id, identity_data, provider, provider_id,
                               last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_id,
          jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
          'email', v_id::text, now(), now(), now());

  return v_id;
end $$;


create or replace function public.agrima_admin_guard()
returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.agrima_is_admin() then
    raise exception 'only an active admin may manage accounts' using errcode = '42501';
  end if;
end $$;

create or replace function public.agrima_admin_create_user(
  p_username    text,
  p_password    text,
  p_full_name   text default '',
  p_permissions jsonb default '[]'::jsonb
) returns uuid
language plpgsql security definer set search_path = public, auth, extensions as $$
declare
  v_id    uuid := gen_random_uuid();
  v_user  text := lower(btrim(coalesce(p_username, '')));
  v_perms jsonb;
begin
  perform public.agrima_admin_guard();
  if v_user = '' then raise exception 'username is required'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'password must be at least 6 characters'; end if;
  if exists (select 1 from public.agrima_profiles where lower(username) = v_user) then
    raise exception 'username already exists';
  end if;

  /* the screen list, with the dashboard always present so nobody lands nowhere */
  v_perms := coalesce(p_permissions, '[]'::jsonb);
  if not (v_perms ? 'dashboard') then v_perms := v_perms || '["dashboard"]'::jsonb; end if;

  v_id := public.agrima_create_auth_user(v_user, p_password, p_full_name);

  insert into public.agrima_profiles (user_id, email, username, full_name, role, active, permissions)
  values (v_id, v_user || '@agrima.local', v_user, coalesce(p_full_name, ''), 'user', true, v_perms)
  on conflict (user_id) do update
    set username = excluded.username, full_name = excluded.full_name,
        role = excluded.role, active = excluded.active, permissions = excluded.permissions;

  return v_id;
end $$;

create or replace function public.agrima_admin_list_users()
returns table (user_id uuid, username text, full_name text, role text, active boolean,
               permissions jsonb, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.agrima_admin_guard();
  return query
    select p.user_id, p.username, p.full_name, p.role, p.active, p.permissions, p.created_at
    from public.agrima_profiles p
    order by (p.role = 'admin') desc, lower(coalesce(p.username, ''));
end $$;

create or replace function public.agrima_admin_update_user(
  p_user_id     uuid,
  p_password    text default null,
  p_full_name   text default null,
  p_active      boolean default null,
  p_permissions jsonb default null
) returns boolean
language plpgsql security definer set search_path = public, auth, extensions as $$
declare
  v_target public.agrima_profiles;
  v_perms  jsonb;
begin
  perform public.agrima_admin_guard();
  select * into v_target from public.agrima_profiles where user_id = p_user_id;
  if v_target.user_id is null then raise exception 'account not found'; end if;

  /* the admin cannot lock himself out of his own workspace */
  if v_target.role = 'admin' and (p_active is false) then
    raise exception 'the admin account cannot be disabled';
  end if;

  v_perms := coalesce(p_permissions, v_target.permissions);
  if not (v_perms ? 'dashboard') then v_perms := v_perms || '["dashboard"]'::jsonb; end if;

  update public.agrima_profiles
     set full_name   = coalesce(p_full_name, full_name),
         active      = coalesce(p_active, active),
         permissions = v_perms
   where user_id = p_user_id;

  if p_password is not null and length(p_password) > 0 then
    if length(p_password) < 6 then raise exception 'password must be at least 6 characters'; end if;
    update auth.users
       set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
           updated_at = now()
     where id = p_user_id;
  end if;

  return true;
end $$;

create or replace function public.agrima_admin_delete_user(p_user_id uuid)
returns boolean
language plpgsql security definer set search_path = public, auth as $$
declare v_role text;
begin
  perform public.agrima_admin_guard();
  select role into v_role from public.agrima_profiles where user_id = p_user_id;
  if v_role is null then raise exception 'account not found'; end if;
  if v_role = 'admin' then raise exception 'the admin account cannot be deleted'; end if;
  delete from auth.users where id = p_user_id;   /* the profile follows by cascade */
  return true;
end $$;

create or replace function public.agrima_admin_set_password(p_user_id uuid, p_password text)
returns boolean
language plpgsql security definer set search_path = public, auth, extensions as $$
begin
  perform public.agrima_admin_guard();
  if length(coalesce(p_password, '')) < 6 then raise exception 'password must be at least 6 characters'; end if;
  update auth.users
     set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
         updated_at = now()
   where id = p_user_id;
  if not found then raise exception 'account not found'; end if;
  return true;
end $$;

revoke all on function public.agrima_create_auth_user(text, text, text) from public, anon;
revoke all on function public.agrima_admin_guard() from public, anon;
revoke all on function public.agrima_admin_create_user(text, text, text, jsonb) from public, anon;
revoke all on function public.agrima_admin_list_users() from public, anon;
revoke all on function public.agrima_admin_update_user(uuid, text, text, boolean, jsonb) from public, anon;
revoke all on function public.agrima_admin_delete_user(uuid) from public, anon;
revoke all on function public.agrima_admin_set_password(uuid, text) from public, anon;
grant execute on function public.agrima_admin_create_user(text, text, text, jsonb) to authenticated;
grant execute on function public.agrima_admin_list_users() to authenticated;
grant execute on function public.agrima_admin_update_user(uuid, text, text, boolean, jsonb) to authenticated;
grant execute on function public.agrima_admin_delete_user(uuid) to authenticated;
grant execute on function public.agrima_admin_set_password(uuid, text) to authenticated;

-- 5b) first run: creating the admin account ---------------------------------
-- True once an active admin exists. The app shows the login page or, on a
-- brand-new project with no admin yet, the one-time "create the admin" form.
create or replace function public.agrima_admin_exists()
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.agrima_profiles where role = 'admin' and active = true)
$$;

/* The only way a second account can be born without an admin. The database
   refuses it the moment an admin exists, whoever calls it. */
create or replace function public.agrima_bootstrap_admin(
  p_username  text,
  p_password  text,
  p_full_name text default ''
) returns boolean
language plpgsql security definer set search_path = public, auth, extensions as $$
declare
  v_id   uuid;
  v_user text := lower(btrim(coalesce(p_username, 'admin')));
begin
  if exists (select 1 from public.agrima_profiles where role = 'admin') then
    raise exception 'an admin already exists' using errcode = '42501';
  end if;
  if v_user = '' then raise exception 'username is required'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'password must be at least 6 characters'; end if;
  if exists (select 1 from public.agrima_profiles where lower(username) = v_user) then
    raise exception 'username already exists';
  end if;

  v_id := public.agrima_create_auth_user(v_user, p_password, p_full_name);

  insert into public.agrima_profiles (user_id, email, username, full_name, role, active, permissions)
  values (v_id, v_user || '@agrima.local', v_user, coalesce(p_full_name, ''), 'admin', true, '[]'::jsonb)
  on conflict (user_id) do nothing;

  return true;
end $$;

revoke all on function public.agrima_admin_exists() from public;
revoke all on function public.agrima_bootstrap_admin(text, text, text) from public;
grant execute on function public.agrima_admin_exists() to anon, authenticated;
grant execute on function public.agrima_bootstrap_admin(text, text, text) to anon, authenticated;

-- 6) notes ----------------------------------------------------------------
-- • Passwords are hashed by Postgres itself (bcrypt through pgcrypto). No
--   plain password is stored anywhere, and none is written in this repo.
-- • The only key in the browser is the publishable/anon key. The service_role
--   key is never used, never stored, and never leaves the Supabase dashboard.
-- • Every account-management function checks agrima_is_admin() inside the
--   database, so a signed-in non-admin calling them directly is refused.
