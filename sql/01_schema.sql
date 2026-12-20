/* =========================================================================
   Agrima — 01_schema.sql (cloud sync v1)
   -------------------------------------------------------------------------
   The cloud mirror of the app's local IndexedDB database (js/database.js).
   One row per local record, identified by its stable `sid`, carrying the
   whole record in `payload` plus a few typed columns used for indexing and
   for uniqueness. Safe to re-run: every statement is IF NOT EXISTS /
   OR REPLACE, and nothing here drops or rewrites an existing object.
   ========================================================================= */

-- 0) extensions -----------------------------------------------------------
create extension if not exists "pgcrypto";

-- 1) people ---------------------------------------------------------------
-- One row per Supabase Auth user. The FIRST account to sign up becomes the
-- active owner of the workspace; every later sign-up lands inactive and can
-- read nothing until the owner activates it.
create table if not exists public.agrima_profiles (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  email      text,
  full_name  text,
  active     boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.agrima_set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists trg_agrima_profiles_updated on public.agrima_profiles;
create trigger trg_agrima_profiles_updated
  before update on public.agrima_profiles
  for each row execute function public.agrima_set_updated_at();

create or replace function public.agrima_handle_new_user()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  first_user boolean;
begin
  select not exists (select 1 from public.agrima_profiles where active = true)
    into first_user;
  insert into public.agrima_profiles (user_id, email, full_name, active)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    first_user
  )
  on conflict (user_id) do nothing;
  return new;
end $$;

drop trigger if exists trg_agrima_on_auth_user_created on auth.users;
create trigger trg_agrima_on_auth_user_created
  after insert on auth.users
  for each row execute function public.agrima_handle_new_user();

-- 2) sync tables ----------------------------------------------------------
-- Shared shape: sid (the record's stable id) + payload (the record exactly as
-- the app understands it) + updated_at (the pull cursor) + deleted (a soft
-- delete that travels between devices). Typed columns exist for indexing and
-- for uniqueness at the database level.

create table if not exists public.agrima_products (
  sid        uuid primary key,
  payload    jsonb not null,
  updated_at timestamptz not null default now(),
  deleted    boolean not null default false,
  combo      text,
  updated_by uuid default auth.uid()
);
create table if not exists public.agrima_transactions (
  sid        uuid primary key,
  payload    jsonb not null,
  updated_at timestamptz not null default now(),
  deleted    boolean not null default false,
  doc_date   date,
  permit_no  integer,
  fingerprint text,
  updated_by uuid default auth.uid()
);
create table if not exists public.agrima_rolls (
  sid        uuid primary key,
  payload    jsonb not null,
  updated_at timestamptz not null default now(),
  deleted    boolean not null default false,
  roll_no    integer,
  updated_by uuid default auth.uid()
);
create table if not exists public.agrima_reels (
  sid        uuid primary key,
  payload    jsonb not null,
  updated_at timestamptz not null default now(),
  deleted    boolean not null default false,
  roll_no    integer,
  reel_no    integer,
  updated_by uuid default auth.uid()
);
create table if not exists public.agrima_permits (
  sid        uuid primary key,
  payload    jsonb not null,
  updated_at timestamptz not null default now(),
  deleted    boolean not null default false,
  permit_no  integer,
  cls        text,
  status     text,
  doc_date   date,
  updated_by uuid default auth.uid()
);
create table if not exists public.agrima_customers (
  sid        uuid primary key,
  payload    jsonb not null,
  updated_at timestamptz not null default now(),
  deleted    boolean not null default false,
  name_key   text,
  updated_by uuid default auth.uid()
);
create table if not exists public.agrima_suppliers (
  sid        uuid primary key,
  payload    jsonb not null,
  updated_at timestamptz not null default now(),
  deleted    boolean not null default false,
  code       text,
  name_key   text,
  updated_by uuid default auth.uid()
);
create table if not exists public.agrima_purchases (
  sid         uuid primary key,
  payload     jsonb not null,
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false,
  seq         integer,
  supplier_sid uuid references public.agrima_suppliers(sid) on delete set null,
  updated_by uuid default auth.uid()
);
create table if not exists public.agrima_receives (
  sid         uuid primary key,
  payload     jsonb not null,
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false,
  reel_sid    uuid,
  purchase_sid uuid,
  updated_by uuid default auth.uid()
);
create table if not exists public.agrima_supreturns (
  sid         uuid primary key,
  payload     jsonb not null,
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false,
  seq         integer,
  supplier_sid uuid references public.agrima_suppliers(sid) on delete set null,
  updated_by uuid default auth.uid()
);
create table if not exists public.agrima_qualityissues (
  sid         uuid primary key,
  payload     jsonb not null,
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false,
  updated_by uuid default auth.uid()
);
create table if not exists public.agrima_audit (
  sid        uuid primary key,
  payload    jsonb not null,
  at         timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
create table if not exists public.agrima_settings (
  key        text primary key,
  value      jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

-- 3) updated_at kept current on every write -------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'agrima_products','agrima_transactions','agrima_rolls','agrima_reels',
    'agrima_permits','agrima_customers','agrima_suppliers','agrima_purchases',
    'agrima_receives','agrima_supreturns','agrima_qualityissues'
  ] loop
    execute format('drop trigger if exists trg_%s_updated on public.%I', t, t);
    execute format(
      'create trigger trg_%s_updated before update on public.%I
         for each row execute function public.agrima_set_updated_at()', t, t);
  end loop;
end $$;

-- 4) indexes --------------------------------------------------------------
-- the pull cursor index is the important one: every sync reads by updated_at
create index if not exists idx_agrima_products_updated     on public.agrima_products (updated_at);
create index if not exists idx_agrima_transactions_updated on public.agrima_transactions (updated_at);
create index if not exists idx_agrima_rolls_updated        on public.agrima_rolls (updated_at);
create index if not exists idx_agrima_reels_updated        on public.agrima_reels (updated_at);
create index if not exists idx_agrima_permits_updated      on public.agrima_permits (updated_at);
create index if not exists idx_agrima_customers_updated    on public.agrima_customers (updated_at);
create index if not exists idx_agrima_suppliers_updated    on public.agrima_suppliers (updated_at);
create index if not exists idx_agrima_purchases_updated    on public.agrima_purchases (updated_at);
create index if not exists idx_agrima_receives_updated     on public.agrima_receives (updated_at);
create index if not exists idx_agrima_supreturns_updated   on public.agrima_supreturns (updated_at);
create index if not exists idx_agrima_qualityissues_updated on public.agrima_qualityissues (updated_at);
create index if not exists idx_agrima_audit_at             on public.agrima_audit (at);
create index if not exists idx_agrima_settings_updated     on public.agrima_settings (updated_at);

create index if not exists idx_agrima_transactions_doc_date on public.agrima_transactions (doc_date);
create index if not exists idx_agrima_reels_roll_no on public.agrima_reels (roll_no);
create index if not exists idx_agrima_permits_doc_date on public.agrima_permits (doc_date);
create index if not exists idx_agrima_customers_name_key on public.agrima_customers (name_key);
create index if not exists idx_agrima_purchases_supplier on public.agrima_purchases (supplier_sid);

-- 5) uniqueness across devices -------------------------------------------
-- Partial on deleted = false so a soft delete never blocks re-creating the
-- same number later, exactly as the local database enforces it.
create unique index if not exists uq_agrima_products_combo
  on public.agrima_products (combo) where deleted = false and combo is not null;
create unique index if not exists uq_agrima_rolls_roll_no
  on public.agrima_rolls (roll_no) where deleted = false and roll_no is not null;
create unique index if not exists uq_agrima_reels_roll_reel
  on public.agrima_reels (roll_no, reel_no) where deleted = false and roll_no is not null and reel_no is not null;
create unique index if not exists uq_agrima_permits_cls_permit_no
  on public.agrima_permits (cls, permit_no) where deleted = false and permit_no is not null;
create unique index if not exists uq_agrima_customers_name_key
  on public.agrima_customers (name_key) where deleted = false and name_key is not null;
create unique index if not exists uq_agrima_suppliers_code
  on public.agrima_suppliers (code) where deleted = false and code is not null;
create unique index if not exists uq_agrima_suppliers_name_key
  on public.agrima_suppliers (name_key) where deleted = false and name_key is not null;
create unique index if not exists uq_agrima_purchases_seq
  on public.agrima_purchases (seq) where deleted = false and seq is not null;
create unique index if not exists uq_agrima_supreturns_seq
  on public.agrima_supreturns (seq) where deleted = false and seq is not null;
