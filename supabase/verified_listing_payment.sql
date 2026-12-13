create table if not exists public.venue_listing_drafts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  submitted_venue_id uuid references public.venues(id) on delete set null,
  created_at timestamptz not null default now()
);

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

grant select, insert, update on public.venue_owner_contacts to authenticated;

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
      'id', 'owner_id', 'status', 'property_code', 'created_at', 'updated_at'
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

alter table public.venue_listing_drafts enable row level security;

drop policy if exists "Owners can view their listing drafts" on public.venue_listing_drafts;
create policy "Owners can view their listing drafts"
  on public.venue_listing_drafts for select to authenticated
  using (auth.uid() = owner_id);

drop policy if exists "Owners can create their listing drafts" on public.venue_listing_drafts;
create policy "Owners can create their listing drafts"
  on public.venue_listing_drafts for insert to authenticated
  with check (auth.uid() = owner_id and submitted_venue_id is null);

grant select, insert on public.venue_listing_drafts to authenticated;

alter table public.payments
  add column if not exists venue_draft_id uuid
  references public.venue_listing_drafts(id) on delete set null;

alter table public.payments
  add column if not exists plan_code text not null default 'verified_listing';

alter table public.payments
  add column if not exists invoice_to_name text not null default '',
  add column if not exists invoice_to_address text not null default '',
  add column if not exists invoice_to_state text not null default '',
  add column if not exists invoice_to_gstin text not null default '';

alter table public.payments
  add column if not exists legacy_gst_inclusive boolean;
update public.payments
  set legacy_gst_inclusive = true
  where legacy_gst_inclusive is null;
alter table public.payments
  alter column legacy_gst_inclusive set default false,
  alter column legacy_gst_inclusive set not null;

drop policy if exists "Owners can submit their own payments" on public.payments;
create policy "Owners can submit their own payments" on public.payments
  for insert to authenticated
  with check (
    auth.uid() = owner_id
    and status = 'pending'
    and legacy_gst_inclusive = false
  );

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'payments_plan_code_allowed'
      and conrelid = 'public.payments'::regclass
  ) then
    alter table public.payments
      add constraint payments_plan_code_allowed
      check (plan_code in ('verified_listing', 'pro_marketing'));
  end if;
end;
$$;

create unique index if not exists payments_one_active_listing_payment_idx
  on public.payments(venue_draft_id)
  where venue_draft_id is not null and status in ('pending', 'verified');

create or replace function public.verify_payment(p_payment_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_pay public.payments%rowtype;
  v_draft public.venue_listing_drafts%rowtype;
  v_payload jsonb;
  v_venue_id uuid;
  v_invoice text;
  v_plan_name text;
  v_plan_amount integer;
  v_start date;
  v_expiry date;
  v_current date;
  v_current_amount integer;
  v_photo_limit integer;
begin
  if not public.has_role(auth.uid(), 'admin') then
    raise exception 'Only admins can verify payments';
  end if;

  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then raise exception 'Payment not found'; end if;
  if v_pay.status = 'verified' then return v_pay.invoice_number; end if;
  if v_pay.status <> 'pending' then raise exception 'Only pending payments can be verified'; end if;
  if v_pay.plan_code not in ('verified_listing', 'pro_marketing') then
    raise exception 'Unsupported subscription plan';
  end if;

  if v_pay.plan_code = 'pro_marketing' then
    v_plan_name := 'VENUES LOCATION Pro Marketing';
    v_plan_amount := 36500;
  else
    v_plan_name := 'VENUES LOCATION Verified Listing';
    v_plan_amount := 3650;
  end if;
  if (
    (v_pay.legacy_gst_inclusive and v_pay.amount <> v_plan_amount)
    or (not v_pay.legacy_gst_inclusive and v_pay.amount <> round(v_plan_amount * 1.18)::integer)
  ) then
    raise exception 'Payment amount does not match the selected plan';
  end if;

  -- Serialize account renewals and upgrades, including payments for different drafts.
  perform pg_advisory_xact_lock(hashtextextended(v_pay.owner_id::text, 0));
  select expires_on, amount into v_current, v_current_amount
    from public.subscriptions
    where owner_id = v_pay.owner_id and status = 'active'
    for update;
  if (v_current is null or v_current >= current_date) and v_current_amount > v_plan_amount then
    raise exception 'An active account plan cannot be downgraded through a payment';
  end if;

  v_invoice := 'OMS/INV/' || to_char(now(), 'YYYY') || '/' || nextval('public.invoice_seq');
  v_start := current_date;
  if v_current is not null and v_current > current_date then
    v_expiry := v_current + interval '1 year';
  else
    v_expiry := current_date + interval '1 year';
  end if;

  -- Activate within this transaction before inserting the paid listing.
  -- Any draft validation failure rolls back both changes.
  insert into public.subscriptions (owner_id, plan_name, status, amount, started_on, expires_on, invoice_number)
  values (v_pay.owner_id, v_plan_name, 'active', v_plan_amount, v_start, v_expiry, v_invoice)
  on conflict (owner_id) do update
    set plan_name = excluded.plan_name, status = 'active', amount = excluded.amount,
        started_on = coalesce(public.subscriptions.started_on, excluded.started_on),
        expires_on = excluded.expires_on, invoice_number = excluded.invoice_number;

  v_photo_limit := case when v_pay.plan_code = 'pro_marketing' then 60 else 20 end;

  if v_pay.venue_draft_id is not null then
    select * into v_draft
    from public.venue_listing_drafts
    where id = v_pay.venue_draft_id
    for update;
    if not found then raise exception 'Venue listing draft not found'; end if;
    if v_draft.owner_id <> v_pay.owner_id then raise exception 'Payment owner does not match listing owner'; end if;
    if v_draft.submitted_venue_id is not null then raise exception 'Listing draft was already submitted'; end if;

    v_payload := v_draft.payload;
    if v_payload->>'plan_code' is distinct from v_pay.plan_code then
      raise exception 'Payment plan does not match the saved listing draft';
    end if;
    if jsonb_typeof(v_payload->'photos') = 'array'
      and jsonb_array_length(v_payload->'photos') > v_photo_limit then
      raise exception 'This listing allows up to % photos', v_photo_limit;
    end if;
    if coalesce(trim(v_payload->>'name'), '') = ''
      or coalesce(trim(v_payload->>'slug'), '') = ''
      or coalesce(trim(v_payload->>'category'), '') = ''
      or coalesce(trim(v_payload->>'city'), '') = '' then
      raise exception 'Listing draft is missing required venue details';
    end if;

    insert into public.venues (
      owner_id, name, slug, category, subcategory, city, state, area, pincode,
      film_category, film_subcategory, address,
      capacity, starting_price, parking, description, amenities, suitable_for,
      booking_purposes, booking_restrictions, photos, video_url, map_query,
      gst_number, status
    ) values (
      v_draft.owner_id,
      v_payload->>'name',
      v_payload->>'slug',
      v_payload->>'category',
      case when jsonb_typeof(v_payload->'subcategory') = 'array'
        then array(select jsonb_array_elements_text(v_payload->'subcategory')) else '{}'::text[] end,
      v_payload->>'city',
      coalesce(v_payload->>'state', ''),
      coalesce(v_payload->>'area', ''),
      coalesce(v_payload->>'pincode', ''),
      coalesce(v_payload->>'film_category', ''),
      case when jsonb_typeof(v_payload->'film_subcategory') = 'array'
        then array(select jsonb_array_elements_text(v_payload->'film_subcategory')) else '{}'::text[] end,
      coalesce(v_payload->>'address', ''),
      coalesce(nullif(v_payload->>'capacity', '')::integer, 0),
      coalesce(nullif(v_payload->>'starting_price', '')::integer, 0),
      coalesce(v_payload->>'parking', ''),
      coalesce(v_payload->>'description', ''),
      case when jsonb_typeof(v_payload->'amenities') = 'array'
        then array(select jsonb_array_elements_text(v_payload->'amenities')) else '{}'::text[] end,
      case when jsonb_typeof(v_payload->'suitable_for') = 'array'
        then array(select jsonb_array_elements_text(v_payload->'suitable_for')) else '{}'::text[] end,
      case when jsonb_typeof(v_payload->'booking_purposes') = 'array'
        then array(select jsonb_array_elements_text(v_payload->'booking_purposes')) else '{}'::text[] end,
      case when jsonb_typeof(v_payload->'booking_restrictions') = 'array'
        then array(select jsonb_array_elements_text(v_payload->'booking_restrictions')) else '{}'::text[] end,
      case when jsonb_typeof(v_payload->'photos') = 'array'
        then array(select jsonb_array_elements_text(v_payload->'photos')) else '{}'::text[] end,
      coalesce(v_payload->>'video_url', ''),
      coalesce(v_payload->>'map_query', ''),
      coalesce(v_payload->>'gst_number', ''),
      'pending'
    ) returning id into v_venue_id;

    insert into public.venue_owner_contacts (
      venue_id, owner_id, contact_name, contact_mobile, contact_email
    ) values (
      v_venue_id,
      v_draft.owner_id,
      nullif(trim(v_payload->>'owner_contact_name'), ''),
      nullif(trim(v_payload->>'owner_contact_mobile'), ''),
      nullif(lower(trim(v_payload->>'owner_contact_email')), '')
    );

    update public.venue_listing_drafts
      set submitted_venue_id = v_venue_id
      where id = v_draft.id;
  end if;

  update public.payments
    set status = 'verified', invoice_number = v_invoice, verified_by = auth.uid(), verified_at = now()
    where id = p_payment_id;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, entity_label, from_value, to_value)
  values (auth.uid(), 'payment_verified', 'payment', p_payment_id, v_plan_name, 'pending', 'verified');

  return v_invoice;
end;
$$;