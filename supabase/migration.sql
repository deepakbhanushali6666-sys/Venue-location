-- =====================================================================
-- VenueConnect Hub / VENUES LOCATION — Consolidated Supabase Schema
-- =====================================================================
-- Run this once in the Supabase SQL editor (or `supabase db push` after
-- pasting it into a migration file) against a FRESH project. It creates
-- every table, type, function, trigger, RLS policy and storage policy
-- needed by the frontend + backend in this repo.
--
-- Safe to re-run: types/tables/policies/triggers are (re)created
-- idempotently via guards or CREATE OR REPLACE.
-- =====================================================================

create extension if not exists pgcrypto;

-- =====================================================================
-- ENUM TYPES
-- =====================================================================
do $$ begin
  create type public.app_role as enum ('admin', 'owner');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.venue_status as enum ('pending', 'approved', 'rejected');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.lead_status as enum ('New', 'Contacted', 'Negotiation', 'Site Visit', 'Booked', 'Closed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.subscription_status as enum ('inactive', 'active', 'expired', 'cancelled');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.payment_status as enum ('pending', 'verified', 'rejected');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.payment_method as enum ('upi', 'bank', 'cash', 'online');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.review_status as enum ('pending', 'approved', 'rejected');
exception when duplicate_object then null; end $$;

-- =====================================================================
-- TABLES
-- =====================================================================

-- ROLES ----------------------------------------------------------------
create table if not exists public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.app_role not null,
  created_at timestamptz not null default now(),
  unique (user_id, role)
);
alter table public.user_roles enable row level security;

-- PROFILES ---------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  mobile text not null default '',
  email text not null default '',
  auto_lead_contact boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

-- Pads to at least three digits without truncating larger numbers.
create or replace function public.format_code(prefix text, n bigint)
returns text
language sql
immutable
as $$ select prefix || lpad(n::text, greatest(3, length(n::text)), '0') $$;

-- VENUES -----------------------------------------------------------------
create table if not exists public.venues (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  slug text not null unique,
  category text not null,
  city text not null,
  state text not null default '',
  area text not null default '',
  address text not null default '',
  capacity integer not null default 0,
  starting_price integer not null default 0,
  parking text not null default '',
  description text not null default '',
  amenities text[] not null default '{}',
  suitable_for text[] not null default '{}',
  photos text[] not null default '{}',
  video_url text not null default '',
  map_query text not null default '',
  gst_number text not null default '',
  status public.venue_status not null default 'pending',
  featured boolean not null default false,
  show_pricing boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.venues enable row level security;
alter table public.venues add column if not exists show_pricing boolean not null default true;
alter table public.venues add column if not exists booking_purposes text[] not null default '{}';
alter table public.venues add column if not exists booking_restrictions text[] not null default '{}';
create index if not exists idx_venues_status on public.venues(status);
create index if not exists idx_venues_owner on public.venues(owner_id);

-- PROPERTY OWNER CONTACTS -----------------------------------------------
create table if not exists public.venue_owner_contacts (
  venue_id uuid primary key references public.venues(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  contact_name text,
  contact_mobile text,
  contact_email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.venue_owner_contacts
  alter column contact_name drop not null,
  alter column contact_mobile drop not null,
  alter column contact_email drop not null;
alter table public.venue_owner_contacts enable row level security;
drop policy if exists "Owners and admins can view property contacts" on public.venue_owner_contacts;
create policy "Owners and admins can view property contacts"
  on public.venue_owner_contacts for select to authenticated
  using (auth.uid() = owner_id or public.has_role(auth.uid(), 'admin'));
drop policy if exists "Owners can create property contacts" on public.venue_owner_contacts;
create policy "Owners can create property contacts"
  on public.venue_owner_contacts for insert to authenticated
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.venues
      where venues.id = venue_id and venues.owner_id = auth.uid()
    )
  );
drop policy if exists "Owners can update property contacts" on public.venue_owner_contacts;
create policy "Owners can update property contacts"
  on public.venue_owner_contacts for update to authenticated
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.venues
      where venues.id = venue_id and venues.owner_id = auth.uid()
    )
  );

-- LEADS --------------------------------------------------------------
create sequence if not exists public.lead_code_seq start 1;

create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  lead_code text not null unique default public.format_code('OMS-', nextval('public.lead_code_seq')),
  venue_id uuid references public.venues(id) on delete set null,
  venue_name text not null default '',
  customer_name text not null,
  mobile text not null,
  email text not null,
  purpose text not null default 'Other',
  event_date date,
  budget text not null default '',
  guest_count integer,
  message text not null default '',
  status public.lead_status not null default 'New',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.leads enable row level security;
create index if not exists idx_leads_venue on public.leads(venue_id);

-- PROPERTY CODES -------------------------------------------------------
create sequence if not exists public.property_code_seq start 1;
alter table public.venues add column if not exists property_code text;
alter table public.leads add column if not exists property_code text not null default '';

do $$
declare r record;
begin
  for r in select id from public.venues where property_code is null order by created_at, id loop
    update public.venues
    set property_code = public.format_code('VL-', nextval('public.property_code_seq'))
    where id = r.id;
  end loop;
end;
$$;

alter table public.venues alter column property_code set not null;
create unique index if not exists venues_property_code_key on public.venues(property_code);

create or replace function public.set_venue_property_code()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.property_code := public.format_code('VL-', nextval('public.property_code_seq'));
  else
    new.property_code := old.property_code;
  end if;
  return new;
end;
$$;

drop trigger if exists venues_property_code on public.venues;
create trigger venues_property_code
before insert or update of property_code on public.venues
for each row execute function public.set_venue_property_code();

create or replace function public.set_lead_property_code()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.property_code := coalesce((select property_code from public.venues where id = new.venue_id), '');
  return new;
end;
$$;

drop trigger if exists leads_property_code on public.leads;
create trigger leads_property_code
before insert on public.leads
for each row execute function public.set_lead_property_code();

update public.leads l
set property_code = v.property_code
from public.venues v
where v.id = l.venue_id and l.property_code = '';

-- SUBSCRIPTIONS -------------------------------------------------------
create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  plan_name text not null default 'OMSLOCATION Annual',
  amount integer not null default 3650,
  status public.subscription_status not null default 'inactive',
  started_on date,
  expires_on date,
  invoice_number text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id)
);

create or replace function public.admin_assign_subscription(
  p_owner_id uuid,
  p_plan_code text,
  p_auto_lead_contact boolean
)
returns public.subscriptions
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_plan_name text;
  v_amount integer;
  v_started_on date;
  v_expires_on date;
  v_new_expiry date;
  v_subscription public.subscriptions;
begin
  if auth.uid() is null or not public.has_role(auth.uid(), 'admin') then
    raise exception 'Admin access required' using errcode = '42501';
  end if;

  case p_plan_code
    when 'verified_listing' then
      v_plan_name := 'VENUES LOCATION Verified Listing';
      v_amount := 3650;
    when 'pro_marketing' then
      v_plan_name := 'VENUES LOCATION Pro Marketing';
      v_amount := 36500;
    else
      raise exception 'Unsupported subscription plan';
  end case;

  update public.profiles
    set auto_lead_contact = p_auto_lead_contact, updated_at = now()
    where id = p_owner_id;
  if not found then
    raise exception 'Account not found';
  end if;

  select started_on, expires_on
    into v_started_on, v_expires_on
    from public.subscriptions
    where owner_id = p_owner_id
    for update;

  if v_expires_on is not null and v_expires_on > current_date then
    v_new_expiry := (v_expires_on + interval '1 year')::date;
  else
    v_new_expiry := (current_date + interval '1 year')::date;
  end if;

  insert into public.subscriptions (
    owner_id, plan_name, amount, status, started_on, expires_on, invoice_number
  ) values (
    p_owner_id, v_plan_name, v_amount, 'active', coalesce(v_started_on, current_date), v_new_expiry, ''
  )
  on conflict (owner_id) do update
    set plan_name = excluded.plan_name,
        amount = excluded.amount,
        status = 'active',
        started_on = coalesce(public.subscriptions.started_on, excluded.started_on),
        expires_on = excluded.expires_on,
        invoice_number = '',
        updated_at = now()
  returning * into v_subscription;

  return v_subscription;
end;
$$;
revoke all on function public.admin_assign_subscription(uuid, text, boolean) from public;
grant execute on function public.admin_assign_subscription(uuid, text, boolean) to authenticated;

create or replace function public.admin_set_lead_contact_access(
  p_owner_id uuid,
  p_auto_lead_contact boolean
)
returns public.profiles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_profile public.profiles;
begin
  if auth.uid() is null or not public.has_role(auth.uid(), 'admin') then
    raise exception 'Admin access required' using errcode = '42501';
  end if;

  update public.profiles
    set auto_lead_contact = p_auto_lead_contact, updated_at = now()
    where id = p_owner_id
    returning * into v_profile;
  if not found then
    raise exception 'Account not found';
  end if;

  return v_profile;
end;
$$;
revoke all on function public.admin_set_lead_contact_access(uuid, boolean) from public;
grant execute on function public.admin_set_lead_contact_access(uuid, boolean) to authenticated;
alter table public.subscriptions enable row level security;

-- AUDIT LOG --------------------------------------------------------------
create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  entity_label text not null default '',
  from_value text not null default '',
  to_value text not null default '',
  created_at timestamptz not null default now()
);
alter table public.audit_log enable row level security;
create index if not exists audit_log_created_at_idx on public.audit_log (created_at desc);
create index if not exists audit_log_entity_type_idx on public.audit_log (entity_type);

-- PAYMENTS -----------------------------------------------------------
create sequence if not exists public.invoice_seq start 1001;

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  amount integer not null default 3650,
  plan_code text not null default 'verified_listing'
    check (plan_code in ('verified_listing', 'pro_marketing')),
  legacy_gst_inclusive boolean not null default false,
  method public.payment_method not null default 'upi',
  reference text not null default '',
  payer_name text not null default '',
  note text not null default '',
  status public.payment_status not null default 'pending',
  admin_note text not null default '',
  invoice_number text not null default '',
  invoice_to_name text not null default '',
  invoice_to_address text not null default '',
  invoice_to_state text not null default '',
  invoice_to_gstin text not null default '',
  verified_by uuid,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.payments enable row level security;

-- ADMIN BOOTSTRAP EMAILS -----------------------------------------------
create table if not exists public.admin_bootstrap_emails (
  email text primary key,
  created_at timestamptz not null default now()
);
alter table public.admin_bootstrap_emails enable row level security;

insert into public.admin_bootstrap_emails (email) values ('info@venueslocation.com')
  on conflict (email) do nothing;

-- VENUE REVIEWS ----------------------------------------------------------
create table if not exists public.venue_reviews (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues(id) on delete cascade,
  reviewer_id uuid not null references auth.users(id) on delete cascade,
  reviewer_name text not null default '',
  rating integer not null check (rating between 1 and 5),
  title text not null default '',
  comment text not null default '',
  status public.review_status not null default 'pending',
  admin_note text not null default '',
  moderated_by uuid,
  moderated_at timestamptz,
  owner_reply text not null default '',
  owner_reply_by uuid,
  owner_reply_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (venue_id, reviewer_id)
);
alter table public.venue_reviews enable row level security;
create index if not exists venue_reviews_venue_idx on public.venue_reviews (venue_id, status);
create index if not exists venue_reviews_status_idx on public.venue_reviews (status, created_at desc);

-- VENUE CATEGORIES --------------------------------------------------------
-- Admin-managed list of top-level venue categories (replaces the hardcoded
-- frontend enum). Public read-only, writes restricted to admins.
create table if not exists public.venue_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  slug text not null unique,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.venue_categories enable row level security;
alter table public.venue_categories add column if not exists kind text not null default 'venue';
alter table public.venue_categories drop constraint if exists venue_categories_name_key;
alter table public.venue_categories drop constraint if exists venue_categories_slug_key;
create unique index if not exists venue_categories_kind_name_key on public.venue_categories(kind, name);
create unique index if not exists venue_categories_kind_slug_key on public.venue_categories(kind, slug);
create index if not exists idx_venue_categories_sort on public.venue_categories(sort_order);

-- VENUE SUBCATEGORIES ------------------------------------------------------
-- Admin-managed subcategories nested under a category (e.g. Haveli, Studio
-- Sets under "Film Shooting Locations"). Replaces the old flat "type of
-- location" checklist on the listing form.
create table if not exists public.venue_subcategories (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.venue_categories(id) on delete cascade,
  name text not null,
  slug text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (category_id, slug)
);
alter table public.venue_subcategories enable row level security;
create index if not exists idx_venue_subcategories_category on public.venue_subcategories(category_id);

-- venues.subcategory holds the chosen subcategory names for a listing (multi-select).
alter table public.venues add column if not exists subcategory text[] not null default '{}'::text[];

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'venues' and column_name = 'subcategory' and data_type = 'text'
  ) then
    alter table public.venues
      alter column subcategory drop default,
      alter column subcategory type text[] using case when subcategory = '' then '{}'::text[] else array[subcategory] end,
      alter column subcategory set default '{}'::text[];
  end if;
end $$;

-- =====================================================================
-- FUNCTIONS
-- =====================================================================

create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role = _role);
$$;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  insert into public.profiles (id, full_name, mobile, email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    coalesce(new.raw_user_meta_data ->> 'mobile', ''),
    coalesce(new.email, '')
  )
  on conflict (id) do nothing;

  insert into public.user_roles (user_id, role)
  values (new.id, 'owner')
  on conflict (user_id, role) do nothing;

  if exists (
    select 1 from public.admin_bootstrap_emails b
    where lower(b.email) = lower(coalesce(new.email, ''))
  ) then
    insert into public.user_roles (user_id, role)
    values (new.id, 'admin')
    on conflict (user_id, role) do nothing;
  end if;

  return new;
end;
$$;

create or replace function public.log_venue_change()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if new.status is distinct from old.status then
    insert into public.audit_log (actor_id, action, entity_type, entity_id, entity_label, from_value, to_value)
    values (auth.uid(), 'venue_status_changed', 'venue', new.id, new.name, old.status::text, new.status::text);
  end if;
  if new.featured is distinct from old.featured then
    insert into public.audit_log (actor_id, action, entity_type, entity_id, entity_label, from_value, to_value)
    values (auth.uid(), 'venue_featured_changed', 'venue', new.id, new.name, old.featured::text, new.featured::text);
  end if;
  return new;
end;
$$;

create or replace function public.log_venue_created()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  insert into public.audit_log (actor_id, action, entity_type, entity_id, entity_label, from_value, to_value)
  values (auth.uid(), 'venue_created', 'venue', new.id, new.name, '', new.status::text);
  return new;
end;
$$;

create or replace function public.log_lead_created()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  insert into public.audit_log (actor_id, action, entity_type, entity_id, entity_label, from_value, to_value)
  values (auth.uid(), 'lead_created', 'lead', new.id, new.lead_code, '', new.status::text);
  return new;
end;
$$;

create or replace function public.log_lead_status_change()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if new.status is distinct from old.status then
    insert into public.audit_log (actor_id, action, entity_type, entity_id, entity_label, from_value, to_value)
    values (auth.uid(), 'lead_status_changed', 'lead', new.id, new.lead_code, old.status::text, new.status::text);
  end if;
  return new;
end;
$$;

create or replace function public.log_review_moderation()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if new.status is distinct from old.status then
    insert into public.audit_log (actor_id, action, entity_type, entity_id, entity_label, from_value, to_value)
    values (auth.uid(), 'review_status_changed', 'review', new.id, left(coalesce(new.title, ''), 120), old.status::text, new.status::text);
  end if;
  return new;
end;
$$;

create or replace function public.submit_lead(
  p_customer_name text,
  p_mobile text,
  p_email text,
  p_purpose text default 'Other',
  p_venue_id uuid default null,
  p_venue_name text default null,
  p_event_date date default null,
  p_budget text default null,
  p_guest_count integer default null,
  p_message text default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
begin
  if coalesce(trim(p_customer_name),'') = '' or coalesce(trim(p_mobile),'') = '' then
    raise exception 'Name and mobile are required';
  end if;

  insert into public.leads (customer_name, mobile, email, purpose, venue_id, venue_name, event_date, budget, guest_count, message)
  values (left(trim(p_customer_name),120), left(trim(p_mobile),20), left(coalesce(p_email,''),160), coalesce(p_purpose,'Other'),
          p_venue_id, left(coalesce(p_venue_name,''),160), p_event_date, left(coalesce(p_budget,''),80), p_guest_count, left(coalesce(p_message,''),2000))
  returning lead_code into v_code;

  return v_code;
end;
$$;

create or replace function public.verify_payment(p_payment_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_pay public.payments%rowtype;
  v_invoice text;
  v_start date;
  v_expiry date;
  v_current date;
  v_plan_amount integer;
begin
  if not public.has_role(auth.uid(), 'admin') then
    raise exception 'Only admins can verify payments';
  end if;

  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then raise exception 'Payment not found'; end if;
  if v_pay.status = 'verified' then return v_pay.invoice_number; end if;

  if v_pay.plan_code = 'pro_marketing' then
    v_plan_amount := 36500;
  elsif v_pay.plan_code = 'verified_listing' then
    v_plan_amount := 3650;
  else
    raise exception 'Unsupported subscription plan';
  end if;
  if (
    (v_pay.legacy_gst_inclusive and v_pay.amount <> v_plan_amount)
    or (not v_pay.legacy_gst_inclusive and v_pay.amount <> round(v_plan_amount * 1.18)::integer)
  ) then
    raise exception 'Payment amount does not match the selected plan';
  end if;

  v_invoice := 'OMS/INV/' || to_char(now(), 'YYYY') || '/' || nextval('public.invoice_seq');

  select expires_on into v_current from public.subscriptions where owner_id = v_pay.owner_id;
  v_start := current_date;
  if v_current is not null and v_current > current_date then
    v_expiry := v_current + interval '1 year';
  else
    v_expiry := current_date + interval '1 year';
  end if;

  insert into public.subscriptions (owner_id, status, amount, started_on, expires_on, invoice_number)
  values (v_pay.owner_id, 'active', v_plan_amount, v_start, v_expiry, v_invoice)
  on conflict (owner_id) do update
    set status = 'active', amount = excluded.amount, started_on = coalesce(public.subscriptions.started_on, excluded.started_on),
        expires_on = excluded.expires_on, invoice_number = excluded.invoice_number;

  update public.payments
    set status = 'verified', invoice_number = v_invoice, verified_by = auth.uid(), verified_at = now()
    where id = p_payment_id;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, entity_label, from_value, to_value)
  values (auth.uid(), 'payment_verified', 'payment', p_payment_id, v_invoice, 'pending', 'verified');

  return v_invoice;
end;
$$;

create or replace function public.reject_payment(p_payment_id uuid, p_reason text default '')
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if not public.has_role(auth.uid(), 'admin') then
    raise exception 'Only admins can reject payments';
  end if;

  update public.payments
    set status = 'rejected', admin_note = left(coalesce(p_reason,''), 500), verified_by = auth.uid(), verified_at = now()
    where id = p_payment_id;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, entity_label, from_value, to_value)
  values (auth.uid(), 'payment_rejected', 'payment', p_payment_id, left(coalesce(p_reason,''), 120), 'pending', 'rejected');
end;
$$;

-- =====================================================================
-- TRIGGERS
-- =====================================================================

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

drop trigger if exists venues_set_updated_at on public.venues;
create trigger venues_set_updated_at
before update on public.venues
for each row execute function public.set_updated_at();

drop trigger if exists venues_audit_update on public.venues;
create trigger venues_audit_update
after update on public.venues
for each row execute function public.log_venue_change();

drop trigger if exists venues_audit_insert on public.venues;
create trigger venues_audit_insert
after insert on public.venues
for each row execute function public.log_venue_created();

drop trigger if exists leads_set_updated_at on public.leads;
create trigger leads_set_updated_at
before update on public.leads
for each row execute function public.set_updated_at();

drop trigger if exists leads_audit_insert on public.leads;
create trigger leads_audit_insert
after insert on public.leads
for each row execute function public.log_lead_created();

drop trigger if exists leads_audit_update on public.leads;
create trigger leads_audit_update
after update on public.leads
for each row execute function public.log_lead_status_change();

drop trigger if exists subscriptions_set_updated_at on public.subscriptions;
create trigger subscriptions_set_updated_at
before update on public.subscriptions
for each row execute function public.set_updated_at();

drop trigger if exists payments_set_updated_at on public.payments;
create trigger payments_set_updated_at
before update on public.payments
for each row execute function public.set_updated_at();

drop trigger if exists venue_reviews_set_updated_at on public.venue_reviews;
create trigger venue_reviews_set_updated_at
before update on public.venue_reviews
for each row execute function public.set_updated_at();

drop trigger if exists venue_reviews_audit_update on public.venue_reviews;
create trigger venue_reviews_audit_update
after update on public.venue_reviews
for each row execute function public.log_review_moderation();

drop trigger if exists venue_categories_set_updated_at on public.venue_categories;
create trigger venue_categories_set_updated_at
before update on public.venue_categories
for each row execute function public.set_updated_at();

drop trigger if exists venue_subcategories_set_updated_at on public.venue_subcategories;
create trigger venue_subcategories_set_updated_at
before update on public.venue_subcategories
for each row execute function public.set_updated_at();

-- =====================================================================
-- ROW LEVEL SECURITY POLICIES
-- =====================================================================

-- user_roles
drop policy if exists "Users can view their own roles" on public.user_roles;
create policy "Users can view their own roles"
  on public.user_roles for select to authenticated
  using (auth.uid() = user_id or public.has_role(auth.uid(), 'admin'));

-- profiles
drop policy if exists "Users can view their own profile" on public.profiles;
create policy "Users can view their own profile"
  on public.profiles for select to authenticated
  using (auth.uid() = id or public.has_role(auth.uid(), 'admin'));
drop policy if exists "Users can insert their own profile" on public.profiles;
create policy "Users can insert their own profile"
  on public.profiles for insert to authenticated
  with check (auth.uid() = id);
drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
  on public.profiles for update to authenticated
  using (auth.uid() = id) with check (auth.uid() = id);

-- venues
drop policy if exists "Approved venues are public" on public.venues;
create policy "Approved venues are public"
  on public.venues for select to anon, authenticated
  using (status = 'approved');
drop policy if exists "Owners can view their own venues" on public.venues;
create policy "Owners can view their own venues"
  on public.venues for select to authenticated
  using (auth.uid() = owner_id or public.has_role(auth.uid(), 'admin'));
drop policy if exists "Owners can create their own venues" on public.venues;
create policy "Owners can create their own venues"
  on public.venues for insert to authenticated
  with check (auth.uid() = owner_id);
drop policy if exists "Owners can update their own venues" on public.venues;
create policy "Owners can update their own venues"
  on public.venues for update to authenticated
  using (auth.uid() = owner_id or public.has_role(auth.uid(), 'admin'))
  with check (auth.uid() = owner_id or public.has_role(auth.uid(), 'admin'));
drop policy if exists "Owners can delete their own venues" on public.venues;
drop policy if exists "Admins can delete venues" on public.venues;
create policy "Admins can delete venues"
  on public.venues for delete to authenticated
  using (public.has_role(auth.uid(), 'admin'));

-- leads
drop policy if exists "Anyone can submit an enquiry" on public.leads;
create policy "Anyone can submit an enquiry"
  on public.leads for insert to anon, authenticated
  with check (true);
drop policy if exists "Venue owners and admins can view leads" on public.leads;
create policy "Venue owners and admins can view leads"
  on public.leads for select to authenticated
  using (
    public.has_role(auth.uid(), 'admin')
    or exists (select 1 from public.venues v where v.id = leads.venue_id and v.owner_id = auth.uid())
  );
drop policy if exists "Venue owners and admins can update leads" on public.leads;
create policy "Venue owners and admins can update leads"
  on public.leads for update to authenticated
  using (
    public.has_role(auth.uid(), 'admin')
    or exists (select 1 from public.venues v where v.id = leads.venue_id and v.owner_id = auth.uid())
  )
  with check (
    public.has_role(auth.uid(), 'admin')
    or exists (select 1 from public.venues v where v.id = leads.venue_id and v.owner_id = auth.uid())
  );
drop policy if exists "Admins can delete leads" on public.leads;
create policy "Admins can delete leads"
  on public.leads for delete to authenticated
  using (public.has_role(auth.uid(), 'admin'));

-- subscriptions
drop policy if exists "Owners and admins can view subscriptions" on public.subscriptions;
create policy "Owners and admins can view subscriptions"
  on public.subscriptions for select to authenticated
  using (auth.uid() = owner_id or public.has_role(auth.uid(), 'admin'));
drop policy if exists "Owners can create their own subscription" on public.subscriptions;
create policy "Owners can create their own subscription"
  on public.subscriptions for insert to authenticated
  with check (auth.uid() = owner_id);
drop policy if exists "Owners and admins can update subscriptions" on public.subscriptions;
create policy "Owners and admins can update subscriptions"
  on public.subscriptions for update to authenticated
  using (auth.uid() = owner_id or public.has_role(auth.uid(), 'admin'))
  with check (auth.uid() = owner_id or public.has_role(auth.uid(), 'admin'));

-- audit_log
drop policy if exists "Admins can view audit log" on public.audit_log;
create policy "Admins can view audit log"
  on public.audit_log for select to authenticated
  using (public.has_role(auth.uid(), 'admin'::public.app_role));

-- payments
drop policy if exists "Owners and admins can view payments" on public.payments;
create policy "Owners and admins can view payments" on public.payments
  for select to authenticated
  using (auth.uid() = owner_id or public.has_role(auth.uid(), 'admin'));
drop policy if exists "Owners can submit their own payments" on public.payments;
create policy "Owners can submit their own payments" on public.payments
  for insert to authenticated
  with check (
    auth.uid() = owner_id
    and status = 'pending'
    and legacy_gst_inclusive = false
  );
drop policy if exists "Admins can update payments" on public.payments;
create policy "Admins can update payments" on public.payments
  for update to authenticated
  using (public.has_role(auth.uid(), 'admin'))
  with check (public.has_role(auth.uid(), 'admin'));

-- admin_bootstrap_emails
drop policy if exists "Admins can view bootstrap emails" on public.admin_bootstrap_emails;
create policy "Admins can view bootstrap emails" on public.admin_bootstrap_emails
  for select to authenticated using (public.has_role(auth.uid(), 'admin'));

-- venue_reviews
drop policy if exists "Approved reviews are public" on public.venue_reviews;
create policy "Approved reviews are public"
  on public.venue_reviews for select to anon, authenticated
  using (status = 'approved');
drop policy if exists "Reviewers can view their own reviews" on public.venue_reviews;
create policy "Reviewers can view their own reviews"
  on public.venue_reviews for select to authenticated
  using (auth.uid() = reviewer_id);
drop policy if exists "Owners and admins can view reviews for their venues" on public.venue_reviews;
create policy "Owners and admins can view reviews for their venues"
  on public.venue_reviews for select to authenticated
  using (
    public.has_role(auth.uid(), 'admin')
    or exists (select 1 from public.venues v where v.id = venue_reviews.venue_id and v.owner_id = auth.uid())
  );
drop policy if exists "Signed-in users can submit reviews" on public.venue_reviews;
create policy "Signed-in users can submit reviews"
  on public.venue_reviews for insert to authenticated
  with check (auth.uid() = reviewer_id and status = 'pending');
drop policy if exists "Reviewers can edit their own pending reviews" on public.venue_reviews;
create policy "Reviewers can edit their own pending reviews"
  on public.venue_reviews for update to authenticated
  using (auth.uid() = reviewer_id)
  with check (auth.uid() = reviewer_id and status = 'pending');
drop policy if exists "Admins can moderate reviews" on public.venue_reviews;
create policy "Admins can moderate reviews"
  on public.venue_reviews for update to authenticated
  using (public.has_role(auth.uid(), 'admin'))
  with check (public.has_role(auth.uid(), 'admin'));
drop policy if exists "Venue owners can reply to approved reviews" on public.venue_reviews;
create policy "Venue owners can reply to approved reviews"
  on public.venue_reviews for update to authenticated
  using (
    status = 'approved'::public.review_status
    and exists (select 1 from public.venues v where v.id = venue_reviews.venue_id and v.owner_id = auth.uid())
  )
  with check (
    status = 'approved'::public.review_status
    and exists (select 1 from public.venues v where v.id = venue_reviews.venue_id and v.owner_id = auth.uid())
  );
drop policy if exists "Reviewers and admins can delete reviews" on public.venue_reviews;
create policy "Reviewers and admins can delete reviews"
  on public.venue_reviews for delete to authenticated
  using (auth.uid() = reviewer_id or public.has_role(auth.uid(), 'admin'));

-- venue_categories
drop policy if exists "Venue categories are public" on public.venue_categories;
create policy "Venue categories are public"
  on public.venue_categories for select to anon, authenticated
  using (true);
drop policy if exists "Admins can manage venue categories" on public.venue_categories;
create policy "Admins can manage venue categories"
  on public.venue_categories for all to authenticated
  using (public.has_role(auth.uid(), 'admin'))
  with check (public.has_role(auth.uid(), 'admin'));

-- venue_subcategories
drop policy if exists "Venue subcategories are public" on public.venue_subcategories;
create policy "Venue subcategories are public"
  on public.venue_subcategories for select to anon, authenticated
  using (true);
drop policy if exists "Admins can manage venue subcategories" on public.venue_subcategories;
create policy "Admins can manage venue subcategories"
  on public.venue_subcategories for all to authenticated
  using (public.has_role(auth.uid(), 'admin'))
  with check (public.has_role(auth.uid(), 'admin'));

-- =====================================================================
-- TABLE / SEQUENCE / FUNCTION GRANTS (final least-privilege state)
-- =====================================================================

grant select on public.venues to anon;
grant select, insert, update, delete on public.venues to authenticated;
grant all on public.venues to service_role;

grant select on public.venue_reviews to anon;
grant select, insert, update, delete on public.venue_reviews to authenticated;
grant all on public.venue_reviews to service_role;

grant usage on sequence public.lead_code_seq to anon, authenticated, service_role;
grant insert on public.leads to anon;
grant select, insert, update, delete on public.leads to authenticated;
grant all on public.leads to service_role;

grant select, insert, update on public.subscriptions to authenticated;
grant all on public.subscriptions to service_role;

grant select on public.user_roles to authenticated;
grant all on public.user_roles to service_role;

grant select, insert, update on public.profiles to authenticated;
grant all on public.profiles to service_role;

grant select, insert, update on public.venue_owner_contacts to authenticated;
grant all on public.venue_owner_contacts to service_role;

create or replace function public.admin_update_venue_owner_contact(
  p_venue_id uuid,
  p_contact_name text,
  p_contact_mobile text,
  p_contact_email text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_venue public.venues%rowtype;
  v_contact_name text := nullif(trim(p_contact_name), '');
  v_contact_mobile text := nullif(trim(p_contact_mobile), '');
  v_contact_email text := nullif(lower(trim(p_contact_email)), '');
begin
  if not public.has_role(auth.uid(), 'admin') then
    raise exception 'Only admins can update property contact details' using errcode = '42501';
  end if;
  if length(coalesce(v_contact_name, '')) > 200
     or length(coalesce(v_contact_mobile, '')) > 40
     or length(coalesce(v_contact_email, '')) > 254
     or (v_contact_email is not null
         and v_contact_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then
    raise exception 'Property contact details must be valid when provided'
      using errcode = '22023';
  end if;

  select * into v_venue
  from public.venues
  where id = p_venue_id
  for update;
  if not found then
    raise exception 'Venue not found' using errcode = 'P0002';
  end if;

  insert into public.venue_owner_contacts (
    venue_id, owner_id, contact_name, contact_mobile, contact_email, updated_at
  ) values (
    v_venue.id, v_venue.owner_id, v_contact_name, v_contact_mobile, v_contact_email, now()
  )
  on conflict (venue_id) do update set
    owner_id = excluded.owner_id,
    contact_name = excluded.contact_name,
    contact_mobile = excluded.contact_mobile,
    contact_email = excluded.contact_email,
    updated_at = now();

  insert into public.audit_log (
    actor_id, action, entity_type, entity_id, entity_label, from_value, to_value
  ) values (
    auth.uid(),
    'venue_owner_contact_updated',
    'venue',
    v_venue.id,
    v_venue.property_code || ' · ' || v_venue.name,
    'Property contact',
    'Updated'
  );

  return jsonb_build_object(
    'venue_id', v_venue.id,
    'contact_name', v_contact_name,
    'contact_mobile', v_contact_mobile,
    'contact_email', v_contact_email
  );
end;
$$;

revoke all on function public.admin_update_venue_owner_contact(uuid, text, text, text)
  from public, anon;
grant execute on function public.admin_update_venue_owner_contact(uuid, text, text, text)
  to authenticated;

create or replace function public.create_venue_with_owner_contact(
  p_venue jsonb,
  p_contact_name text default null,
  p_contact_mobile text default null,
  p_contact_email text default null
)
returns setof public.venues
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_columns text;
  v_values text;
  v_venue public.venues;
  v_contact_name text := nullif(trim(p_contact_name), '');
  v_contact_mobile text := nullif(trim(p_contact_mobile), '');
  v_contact_email text := nullif(lower(trim(p_contact_email)), '');
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if length(coalesce(v_contact_name, '')) > 200
     or length(coalesce(v_contact_mobile, '')) > 40
     or length(coalesce(v_contact_email, '')) > 254
     or (v_contact_email is not null
         and v_contact_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then
    raise exception 'Property contact details must be valid when provided'
      using errcode = '22023';
  end if;

  select
    string_agg(format('%I', attribute.attname), ', ' order by attribute.attnum),
    string_agg(
      format('(jsonb_populate_record(null::public.venues, $1)).%I', attribute.attname),
      ', ' order by attribute.attnum
    )
  into v_columns, v_values
  from pg_attribute as attribute
  where attribute.attrelid = 'public.venues'::regclass
    and attribute.attnum > 0
    and not attribute.attisdropped
    and p_venue ? attribute.attname
    and attribute.attname not in (
      'id', 'owner_id', 'status', 'show_pricing', 'property_code', 'created_at', 'updated_at'
    );

  if v_columns is null then
    raise exception 'Venue payload has no insertable fields' using errcode = '22023';
  end if;

  execute format(
    'insert into public.venues (owner_id, status, %s)
     select $2, ''pending'', %s
     returning *',
    v_columns,
    v_values
  )
  using p_venue, auth.uid()
  into v_venue;

  insert into public.venue_owner_contacts (
    venue_id, owner_id, contact_name, contact_mobile, contact_email
  ) values (
    v_venue.id, auth.uid(), v_contact_name, v_contact_mobile, v_contact_email
  );

  return next v_venue;
end;
$$;

revoke all on function public.create_venue_with_owner_contact(jsonb, text, text, text) from public;
grant execute on function public.create_venue_with_owner_contact(jsonb, text, text, text) to authenticated;

grant select on public.audit_log to authenticated;
grant all on public.audit_log to service_role;

grant select, insert on public.payments to authenticated;
grant update on public.payments to authenticated;
grant all on public.payments to service_role;

grant all on public.admin_bootstrap_emails to service_role;

grant select on public.venue_categories to anon;
grant select, insert, update, delete on public.venue_categories to authenticated;
grant all on public.venue_categories to service_role;

grant select on public.venue_subcategories to anon;
grant select, insert, update, delete on public.venue_subcategories to authenticated;
grant all on public.venue_subcategories to service_role;

-- =====================================================================
-- SEED DATA — venue categories & subcategories (safe to re-run)
-- =====================================================================

insert into public.venue_categories (name, slug, sort_order) values
  ('Resorts', 'resorts', 1),
  ('Hotels', 'hotels', 2),
  ('Farmhouses', 'farmhouses', 3),
  ('Banquet Halls', 'banquet-halls', 4),
  ('Villas', 'villas', 5),
  ('Studios', 'studios', 6),
  ('Lawns', 'lawns', 7),
  ('Film Shooting Locations', 'film-shooting-locations', 8),
  ('Restaurants', 'restaurants', 9),
  ('Cafes', 'cafes', 10),
  ('Corporate Event Venues', 'corporate-event-venues', 11),
  ('Wedding Venues', 'wedding-venues', 12)
on conflict (kind, slug) do nothing;

-- Migrates the old flat "type of location" checklist into subcategories
-- under Film Shooting Locations.
insert into public.venue_subcategories (category_id, name, slug, sort_order)
select c.id, s.name, s.slug, s.sort_order
from public.venue_categories c
join (values
  ('Airports', 'airports', 1), ('Apartments', 'apartments', 2), ('Arc Structure', 'arc-structure', 3),
  ('Auditorium', 'auditorium', 4), ('Bank', 'bank', 5), ('Bank Locker', 'bank-locker', 6),
  ('Banquets', 'banquets', 7), ('Bar & Restaurant', 'bar-restaurant', 8), ('Bridge', 'bridge', 9),
  ('Buildings', 'buildings', 10), ('Bungalows', 'bungalows', 11), ('Cafe & Bar', 'cafe-bar', 12),
  ('Canteen', 'canteen', 13), ('Car Garages', 'car-garages', 14), ('Chawls', 'chawls', 15),
  ('Cinema Hall', 'cinema-hall', 16), ('Clubs', 'clubs', 17), ('College', 'college', 18),
  ('Conference Room', 'conference-room', 19), ('Container Yards', 'container-yards', 20),
  ('Dance Studio', 'dance-studio', 21), ('Disco & Pub', 'disco-pub', 22), ('Factories', 'factories', 23),
  ('Farm House', 'farm-house', 24), ('Floors', 'floors', 25), ('Glass Building', 'glass-building', 26),
  ('Govt Building', 'govt-building', 27), ('Govt Office', 'govt-office', 28),
  ('Gym Changing Room', 'gym-changing-room', 29), ('Gymnasium', 'gymnasium', 30), ('Haveli', 'haveli', 31),
  ('Hospital', 'hospital', 32), ('Hotel', 'hotel-location', 33), ('Jail', 'jail', 34),
  ('Joggers Park', 'joggers-park', 35), ('Junk Yard', 'junk-yard', 36), ('Kitchen', 'kitchen', 37),
  ('Labs', 'labs', 38), ('Library', 'library', 39), ('Malls', 'malls', 40), ('Markets', 'markets', 41),
  ('Mills', 'mills', 42), ('Office', 'office', 43), ('Palace', 'palace', 44), ('Parking Lot', 'parking-lot', 45),
  ('Petrol Pumps', 'petrol-pumps', 46), ('Ponds & Lakes', 'ponds-lakes', 47),
  ('Recording Studios', 'recording-studios', 48), ('Resort', 'resort-location', 49),
  ('Restaurant', 'restaurant-location', 50), ('Row Houses', 'row-houses', 51), ('School', 'school', 52),
  ('Shops & Stores', 'shops-stores', 53), ('Stadium', 'stadium', 54), ('Studio Sets', 'studio-sets', 55),
  ('Supermarkets', 'supermarkets', 56), ('Swimming Pool', 'swimming-pool', 57),
  ('Tennis Courts', 'tennis-courts', 58), ('Villages', 'villages', 59)
) as s(name, slug, sort_order) on true
where c.slug = 'film-shooting-locations' and c.kind = 'venue'
on conflict (category_id, slug) do nothing;

insert into public.venue_categories (name, slug, kind, sort_order)
select name, slug, 'film', sort_order from public.venue_categories where kind = 'venue'
on conflict (kind, slug) do nothing;

insert into public.venue_subcategories (category_id, name, slug, sort_order)
select film.id, sub.name, sub.slug, sub.sort_order
from public.venue_categories venue
join public.venue_categories film on film.slug = venue.slug and film.kind = 'film'
join public.venue_subcategories sub on sub.category_id = venue.id
where venue.kind = 'venue'
on conflict (category_id, slug) do nothing;

revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.log_venue_change() from public, anon, authenticated;
revoke all on function public.log_venue_created() from public, anon, authenticated;
revoke all on function public.log_lead_created() from public, anon, authenticated;
revoke all on function public.log_lead_status_change() from public, anon, authenticated;
revoke all on function public.log_review_moderation() from public, anon, authenticated;
revoke all on function public.set_venue_property_code() from public, anon, authenticated;
revoke all on function public.set_lead_property_code() from public, anon, authenticated;

revoke all on function public.has_role(uuid, public.app_role) from public, anon;
grant execute on function public.has_role(uuid, public.app_role) to authenticated;

revoke all on function public.verify_payment(uuid) from public, anon;
grant execute on function public.verify_payment(uuid) to authenticated;

revoke all on function public.reject_payment(uuid, text) from public, anon;
grant execute on function public.reject_payment(uuid, text) to authenticated;

revoke all on function public.submit_lead(text, text, text, text, uuid, text, date, text, integer, text) from public;
grant execute on function public.submit_lead(text, text, text, text, uuid, text, date, text, integer, text) to anon, authenticated;

-- =====================================================================
-- STORAGE (venue photos)
-- =====================================================================

insert into storage.buckets (id, name, public)
values ('venue-photos', 'venue-photos', false)
on conflict (id) do nothing;

drop policy if exists "Anyone can view venue photos" on storage.objects;
drop policy if exists "Owners and admins can view venue photos" on storage.objects;
create policy "Owners and admins can view venue photos"
on storage.objects for select to authenticated
using (
  bucket_id = 'venue-photos'
  and (
    (storage.foldername(name))[1] = (auth.uid())::text
    or public.has_role(auth.uid(), 'admin')
  )
);

drop policy if exists "Owners can upload their venue photos" on storage.objects;
create policy "Owners can upload their venue photos"
on storage.objects for insert to authenticated
with check (bucket_id = 'venue-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Owners can update their venue photos" on storage.objects;
create policy "Owners can update their venue photos"
on storage.objects for update to authenticated
using (bucket_id = 'venue-photos' and (storage.foldername(name))[1] = auth.uid()::text)
with check (bucket_id = 'venue-photos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Owners can delete their venue photos" on storage.objects;
create policy "Owners can delete their venue photos"
on storage.objects for delete to authenticated
using (bucket_id = 'venue-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- =====================================================================
-- GALLERY ITEMS (admin-managed photos & video links for the /gallery page)
-- =====================================================================
create table if not exists public.gallery_items (
  id uuid primary key default gen_random_uuid(),
  section text not null check (section in ('testimonial', 'celebrity')),
  media_type text not null default 'photo' check (media_type in ('photo', 'video')),
  url text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.gallery_items enable row level security;
create index if not exists idx_gallery_items_section on public.gallery_items(section, sort_order);

drop policy if exists "Gallery items are public" on public.gallery_items;
create policy "Gallery items are public"
  on public.gallery_items for select to anon, authenticated
  using (true);
drop policy if exists "Admins can manage gallery items" on public.gallery_items;
create policy "Admins can manage gallery items"
  on public.gallery_items for all to authenticated
  using (public.has_role(auth.uid(), 'admin'))
  with check (public.has_role(auth.uid(), 'admin'));

grant select on public.gallery_items to anon;
grant select, insert, update, delete on public.gallery_items to authenticated;
grant all on public.gallery_items to service_role;

-- =====================================================================
-- STORAGE (gallery media) — public bucket so photos render without signed URLs
-- =====================================================================
insert into storage.buckets (id, name, public)
values ('gallery-media', 'gallery-media', true)
on conflict (id) do update set public = true;

drop policy if exists "Anyone can view gallery media" on storage.objects;
create policy "Anyone can view gallery media"
on storage.objects for select to anon, authenticated
using (bucket_id = 'gallery-media');

drop policy if exists "Admins can upload gallery media" on storage.objects;
create policy "Admins can upload gallery media"
on storage.objects for insert to authenticated
with check (bucket_id = 'gallery-media' and public.has_role(auth.uid(), 'admin'));

drop policy if exists "Admins can update gallery media" on storage.objects;
create policy "Admins can update gallery media"
on storage.objects for update to authenticated
using (bucket_id = 'gallery-media' and public.has_role(auth.uid(), 'admin'))
with check (bucket_id = 'gallery-media' and public.has_role(auth.uid(), 'admin'));

drop policy if exists "Admins can delete gallery media" on storage.objects;
create policy "Admins can delete gallery media"
on storage.objects for delete to authenticated
using (bucket_id = 'gallery-media' and public.has_role(auth.uid(), 'admin'));

-- =====================================================================
-- PEOPLE PROFILES (admin-managed team members and advisors)
-- =====================================================================
create table if not exists public.people_profiles (
  id uuid primary key default gen_random_uuid(),
  section text not null check (section in ('team', 'advisor')),
  name text not null,
  title text not null default '',
  description text not null default '',
  photo_url text not null default '',
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.people_profiles enable row level security;
create index if not exists idx_people_profiles_section on public.people_profiles(section, sort_order);

drop policy if exists "People profiles are public" on public.people_profiles;
create policy "People profiles are public"
  on public.people_profiles for select to anon, authenticated
  using (true);
drop policy if exists "Admins can manage people profiles" on public.people_profiles;
create policy "Admins can manage people profiles"
  on public.people_profiles for all to authenticated
  using (public.has_role(auth.uid(), 'admin'))
  with check (public.has_role(auth.uid(), 'admin'));

grant select on public.people_profiles to anon;
grant select, insert, update, delete on public.people_profiles to authenticated;
grant all on public.people_profiles to service_role;

-- =====================================================================
-- VENUE AMENITIES (admin-managed options for listing forms)
-- =====================================================================
create table if not exists public.venue_amenities (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.venue_amenities enable row level security;
create index if not exists idx_venue_amenities_sort on public.venue_amenities(sort_order, name);

drop policy if exists "Venue amenities are public" on public.venue_amenities;
create policy "Venue amenities are public"
  on public.venue_amenities for select to anon, authenticated
  using (true);
drop policy if exists "Admins can manage venue amenities" on public.venue_amenities;
create policy "Admins can manage venue amenities"
  on public.venue_amenities for all to authenticated
  using (public.has_role(auth.uid(), 'admin'))
  with check (public.has_role(auth.uid(), 'admin'));

grant select on public.venue_amenities to anon;
grant select, insert, update, delete on public.venue_amenities to authenticated;
grant all on public.venue_amenities to service_role;

insert into public.venue_amenities (name, sort_order) values
  ('Parking', 1), ('Power Backup', 2), ('Air Conditioning', 3), ('Wi-Fi', 4),
  ('Washrooms', 5), ('Changing Rooms', 6), ('Makeup Rooms', 7), ('Catering/Kitchen', 8),
  ('Accommodation', 9), ('Lift', 10), ('Wheelchair Access', 11), ('Generator', 12),
  ('Security', 13), ('Fire Safety', 14), ('Equipment Loading Access', 15),
  ('Vanity Van Parking', 16), ('Crew Holding Area', 17), ('Nearby Hotels', 18),
  ('Public Transport Access', 19)
on conflict (name) do nothing;

-- =====================================================================
-- VENUE LOCATIONS (admin-managed state and city options)
-- =====================================================================
create table if not exists public.venue_locations (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('state', 'city')),
  name text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (kind, name)
);
alter table public.venue_locations enable row level security;
create index if not exists idx_venue_locations_kind on public.venue_locations(kind, sort_order, name);

drop policy if exists "Venue locations are public" on public.venue_locations;
create policy "Venue locations are public" on public.venue_locations for select to anon, authenticated using (true);
drop policy if exists "Admins can manage venue locations" on public.venue_locations;
create policy "Admins can manage venue locations" on public.venue_locations for all to authenticated
  using (public.has_role(auth.uid(), 'admin')) with check (public.has_role(auth.uid(), 'admin'));

grant select on public.venue_locations to anon;
grant select, insert, update, delete on public.venue_locations to authenticated;
grant all on public.venue_locations to service_role;

insert into public.venue_locations (kind, name, sort_order) values
  ('state', 'Maharashtra', 1),
  ('city', 'Mumbai', 1), ('city', 'Navi Mumbai', 2), ('city', 'Thane', 3),
  ('city', 'Kalyan', 4), ('city', 'Dombivli', 5), ('city', 'Bhiwandi', 6),
  ('city', 'Ulhasnagar', 7), ('city', 'Panvel', 8), ('city', 'Vasai-Virar', 9),
  ('city', 'Palghar', 10), ('city', 'Mira-Bhayandar', 11), ('city', 'Pune', 12),
  ('city', 'Pimpri-Chinchwad', 13), ('city', 'Lonavala', 14), ('city', 'Khandala', 15),
  ('city', 'Karjat', 16), ('city', 'Alibaug', 17), ('city', 'Raigad', 18),
  ('city', 'Nashik', 19), ('city', 'Igatpuri', 20), ('city', 'Trimbak', 21),
  ('city', 'Malegaon', 22), ('city', 'Shirdi', 23), ('city', 'Ahmednagar', 24),
  ('city', 'Aurangabad', 25), ('city', 'Jalna', 26), ('city', 'Beed', 27),
  ('city', 'Latur', 28), ('city', 'Nanded', 29), ('city', 'Parbhani', 30),
  ('city', 'Hingoli', 31), ('city', 'Osmanabad', 32), ('city', 'Nagpur', 33),
  ('city', 'Wardha', 34), ('city', 'Chandrapur', 35), ('city', 'Gadchiroli', 36),
  ('city', 'Bhandara', 37), ('city', 'Gondia', 38), ('city', 'Amravati', 39),
  ('city', 'Akola', 40), ('city', 'Yavatmal', 41), ('city', 'Washim', 42),
  ('city', 'Buldhana', 43), ('city', 'Kolhapur', 44), ('city', 'Sangli', 45),
  ('city', 'Miraj', 46), ('city', 'Ichalkaranji', 47), ('city', 'Satara', 48),
  ('city', 'Solapur', 49), ('city', 'Pandharpur', 50), ('city', 'Ratnagiri', 51),
  ('city', 'Sindhudurg', 52), ('city', 'Mahabaleshwar', 53), ('city', 'Panchgani', 54),
  ('city', 'Dhule', 55), ('city', 'Nandurbar', 56), ('city', 'Jalgaon', 57)
on conflict (kind, name) do nothing;

-- =====================================================================
-- ENQUIRY PURPOSES (admin-managed options used by search and lead forms)
-- =====================================================================
create table if not exists public.venue_purposes (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.venue_purposes enable row level security;
create index if not exists idx_venue_purposes_sort on public.venue_purposes(sort_order, name);

drop policy if exists "Venue purposes are public" on public.venue_purposes;
create policy "Venue purposes are public"
  on public.venue_purposes for select to anon, authenticated using (true);
drop policy if exists "Admins can manage venue purposes" on public.venue_purposes;
create policy "Admins can manage venue purposes"
  on public.venue_purposes for all to authenticated
  using (public.has_role(auth.uid(), 'admin'))
  with check (public.has_role(auth.uid(), 'admin'));

grant select on public.venue_purposes to anon;
grant select, insert, update, delete on public.venue_purposes to authenticated;
grant all on public.venue_purposes to service_role;

insert into public.venue_purposes (name, sort_order) values
  ('Film / Movie Shoot', 1), ('TV Serial Shoot', 2), ('Web Series / OTT Shoot', 3),
  ('Advertisement / TVC Shoot', 4), ('Music Video Shoot', 5), ('Photo Shoot', 6),
  ('Fashion / Catalogue / E-commerce Shoot', 7), ('Pre-Wedding Shoot', 8), ('Wedding', 9),
  ('Destination Wedding', 10), ('Engagement / Reception', 11), ('Birthday Party', 12),
  ('Private Party / Celebration', 13), ('Baby Shower / Family Function', 14), ('Corporate Event', 15),
  ('Corporate Off-site', 16), ('Conference / Meeting', 17), ('Seminar / Workshop / Training', 18),
  ('Product / Brand Launch', 19), ('Exhibition / Pop-up / Showcase', 20),
  ('Performance / Cultural Event', 21), ('Wellness / Yoga / Retreat', 22),
  ('Staycation / Weekend Stay', 23), ('Holiday / Vacation Stay', 24),
  ('Private Dining / Food Event', 25), ('Podcast / Interview / Content Creation', 26),
  ('Reality Show / Digital Content', 27), ('Other', 28)
on conflict (name) do nothing;
