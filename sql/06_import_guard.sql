-- ============================================================================
-- 06_import_guard.sql — stop a second import from duplicating the workspace
--
-- THE BUG THIS CLOSES
-- The import path (js/agrima-legacy-import.js, apply()) empties the device
-- store (DB.wipeAll) and writes the file back in. While an account is signed
-- in, that empty-and-refill travels to the server as deletes plus new rows,
-- and a second run of the same file therefore created a second copy of every
-- row: 2,338 rows appeared on the server after the 19:00 run on 2026-12-21,
-- on top of his own 24,392.
--
-- THE GUARD
-- One singleton row records which device imported the workspace, from which
-- file, and whether that run is open, finished or aborted. The import calls
-- agrima_import_begin() before it writes anything and agrima_import_end()
-- after. The database then refuses:
--   * a second import from a DIFFERENT device once one has finished (the
--     device must match the server);
--   * a different file while a run is still open, or the same run from
--     another device;
--   * the same file again on the same device (it answers already_imported so
--     the app can say so instead of importing twice).
-- Only an admin can clear the lock (agrima_import_unlock), and only after
-- looking at what is on the server.
--
-- It does not touch a single existing row, does not add a unique index (his
-- file carries legitimate identical duplicate rows, so a fingerprint index
-- would reject real data), and does not change any policy.
--
-- CLIENT SIDE (not in this file, needs its own change):
--   * a stable device id, generated once and kept in localStorage;
--   * a fingerprint of the chosen file(s): name + byte size + row counts;
--   * apply(): begin -> wipe -> write -> end, and abort on any failure;
--   * never wipe the device store while signed in without this guard.
--
-- HOW TO RUN: Supabase dashboard -> SQL Editor -> paste -> Run. Safe to run
-- twice. Nothing is created inside a data table.
-- ============================================================================

-- 1) the record ------------------------------------------------------------
create table if not exists public.agrima_import_state (
  id integer primary key check (id = 1),
  device_id text,
  epoch uuid,
  fingerprint text,
  started_at timestamptz,
  finished_at timestamptz,
  aborted boolean not null default false,
  rows_written jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

alter table public.agrima_import_state enable row level security;

drop policy if exists agrima_import_state_read on public.agrima_import_state;
create policy agrima_import_state_read on public.agrima_import_state
 for select using (public.agrima_is_member());

-- reads only: every change goes through the functions below
revoke all on table public.agrima_import_state from anon;
revoke insert, update, delete on table public.agrima_import_state from authenticated;
grant select on table public.agrima_import_state to authenticated;

-- 2) begin: may this device import this file now? -------------------------
create or replace function public.agrima_import_begin(p_device text, p_fingerprint text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.agrima_import_state;
  v_epoch uuid;
begin
  if not public.agrima_can_table('transactions', true) then
    raise exception 'this account may not import' using errcode = '42501';
  end if;
  if coalesce(btrim(p_device), '') = '' then
    raise exception 'the device id is required';
  end if;
  if coalesce(btrim(p_fingerprint), '') = '' then
    raise exception 'the file fingerprint is required';
  end if;

  insert into public.agrima_import_state (id) values (1) on conflict (id) do nothing;
  select * into v from public.agrima_import_state where id = 1 for update;

  /* a run that never closed: only the device that started it may continue */
  if v.finished_at is null and v.started_at is not null
     and v.started_at > now() - interval '6 hours' then
    if v.device_id = p_device and v.fingerprint = p_fingerprint then
      return jsonb_build_object('epoch', v.epoch, 'resumed', true);
    end if;
    raise exception
      'an import from another device started at % and has not finished; ask the admin to unlock it',
      to_char(v.started_at at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI')
      using errcode = '55006';
  end if;

  /* the workspace belongs to the device that imported it */
  if v.finished_at is not null and not v.aborted
     and coalesce(v.device_id, '') <> '' and v.device_id <> p_device then
    raise exception
      'this workspace was imported from another device on %; ask the admin to unlock it',
      to_char(v.finished_at at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI')
      using errcode = '55006';
  end if;

  /* the same file, already imported, on this device */
  if v.finished_at is not null and not v.aborted
     and v.device_id = p_device and v.fingerprint = p_fingerprint then
    return jsonb_build_object(
      'already_imported', true,
      'finished_at', v.finished_at,
      'rows', v.rows_written
    );
  end if;

  v_epoch := gen_random_uuid();
  update public.agrima_import_state
     set device_id = p_device,
         epoch = v_epoch,
         fingerprint = p_fingerprint,
         started_at = now(),
         finished_at = null,
         aborted = false,
         rows_written = '{}'::jsonb,
         updated_at = now(),
         updated_by = (select auth.uid())
   where id = 1;

  return jsonb_build_object('epoch', v_epoch, 'resumed', false);
end $$;

-- 3) end / abort: only the open run may close ----------------------------
create or replace function public.agrima_import_end(p_epoch uuid, p_rows jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v public.agrima_import_state;
begin
  select * into v from public.agrima_import_state where id = 1 for update;
  if v.epoch is null or v.epoch <> p_epoch then
    raise exception 'this import run is not the open one' using errcode = '55006';
  end if;
  update public.agrima_import_state
     set finished_at = now(), aborted = false,
         rows_written = coalesce(p_rows, '{}'::jsonb),
         updated_at = now(), updated_by = (select auth.uid())
   where id = 1;
  return jsonb_build_object('finished_at', now(), 'rows', coalesce(p_rows, '{}'::jsonb));
end $$;

create or replace function public.agrima_import_abort(p_epoch uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare v public.agrima_import_state;
begin
  select * into v from public.agrima_import_state where id = 1 for update;
  if v.epoch is null or v.epoch <> p_epoch then
    raise exception 'this import run is not the open one' using errcode = '55006';
  end if;
  update public.agrima_import_state
     set finished_at = now(), aborted = true,
         updated_at = now(), updated_by = (select auth.uid())
   where id = 1;
  return jsonb_build_object('aborted', true, 'at', now());
end $$;

-- 4) unlock: admin only, after he has looked at the server ---------------
create or replace function public.agrima_import_unlock()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.agrima_is_admin() then
    raise exception 'only an active admin may unlock an import' using errcode = '42501';
  end if;
  update public.agrima_import_state
     set device_id = null, epoch = null, fingerprint = null,
         started_at = null, finished_at = null, aborted = true,
         rows_written = '{}'::jsonb,
         updated_at = now(), updated_by = (select auth.uid())
   where id = 1;
  return jsonb_build_object('unlocked', true, 'at', now());
end $$;

-- 5) status: what the import screen shows before it starts ---------------
create or replace function public.agrima_import_status()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
 select coalesce(
   (select jsonb_build_object(
      'device_id', device_id,
      'fingerprint', fingerprint,
      'started_at', started_at,
      'finished_at', finished_at,
      'aborted', aborted,
      'rows', rows_written,
      'open', (finished_at is null and started_at is not null
               and started_at > now() - interval '6 hours'))
    from public.agrima_import_state where id = 1),
   jsonb_build_object('open', false, 'finished_at', null)
 )
$$;

revoke all on function public.agrima_import_begin(text, text) from public, anon;
revoke all on function public.agrima_import_end(uuid, jsonb) from public, anon;
revoke all on function public.agrima_import_abort(uuid) from public, anon;
revoke all on function public.agrima_import_unlock() from public, anon;
revoke all on function public.agrima_import_status() from public, anon;

grant execute on function public.agrima_import_begin(text, text) to authenticated;
grant execute on function public.agrima_import_end(uuid, jsonb) to authenticated;
grant execute on function public.agrima_import_abort(uuid) to authenticated;
grant execute on function public.agrima_import_unlock() to authenticated;
grant execute on function public.agrima_import_status() to authenticated;

-- 6) confirm
select public.agrima_import_status() as import_state;
