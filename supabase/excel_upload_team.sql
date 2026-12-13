-- Restricted Excel upload access for existing accounts. Run after migration.sql,
-- verified_listing_payment.sql, and location_states.sql.

create table if not exists public.excel_upload_memberships (
  uploader_id uuid primary key references auth.users(id) on delete cascade,
  owner_admin_id uuid not null references auth.users(id) on delete cascade,
  added_by uuid not null references auth.users(id),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint excel_upload_memberships_not_self check (uploader_id <> owner_admin_id)
);

create index if not exists idx_excel_upload_memberships_owner
  on public.excel_upload_memberships(owner_admin_id, active);

alter table public.excel_upload_memberships enable row level security;

drop policy if exists "Admins can view Excel upload member assignments"
  on public.excel_upload_memberships;
drop policy if exists "Admins can view their Excel upload members"
  on public.excel_upload_memberships;
create policy "Admins can view their Excel upload members"
  on public.excel_upload_memberships for select to authenticated
  using (
    owner_admin_id = auth.uid()
    and public.has_role(auth.uid(), 'admin')
  );

drop policy if exists "Uploaders can view their own Excel access"
  on public.excel_upload_memberships;
create policy "Uploaders can view their own Excel access"
  on public.excel_upload_memberships for select to authenticated
  using (uploader_id = auth.uid());

drop policy if exists "Admins can manage their Excel upload members"
  on public.excel_upload_memberships;
create policy "Admins can manage their Excel upload members"
  on public.excel_upload_memberships for all to authenticated
  using (
    owner_admin_id = auth.uid()
    and public.has_role(auth.uid(), 'admin')
  )
  with check (
    owner_admin_id = auth.uid()
    and added_by = auth.uid()
    and public.has_role(auth.uid(), 'admin')
  );

grant select, insert, update on public.excel_upload_memberships to authenticated;

create table if not exists public.excel_venue_imports (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid references public.venues(id) on delete set null,
  owner_admin_id uuid not null references auth.users(id),
  uploader_id uuid references auth.users(id) on delete set null,
  uploader_name text not null default '',
  uploader_email text not null default '',
  property_code text not null default '',
  venue_name text not null default '',
  city text not null default '',
  state text not null default '',
  created_at timestamptz not null default now(),
  unique (venue_id)
);

create index if not exists idx_excel_venue_imports_owner_created
  on public.excel_venue_imports(owner_admin_id, created_at desc);

alter table public.excel_venue_imports enable row level security;

drop policy if exists "Admins can view their Excel venue imports"
  on public.excel_venue_imports;
create policy "Admins can view their Excel venue imports"
  on public.excel_venue_imports for select to authenticated
  using (
    owner_admin_id = auth.uid()
    and public.has_role(auth.uid(), 'admin')
  );

grant select on public.excel_venue_imports to authenticated;

create or replace function public.create_excel_import_venue(
  p_owner_admin_id uuid,
  p_venue jsonb,
  p_contact_name text default null,
  p_contact_mobile text default null,
  p_contact_email text default null
)
returns setof public.venues
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uploader_id uuid := auth.uid();
  v_owner_admin_id uuid := p_owner_admin_id;
  v_uploader_name text := '';
  v_uploader_email text := '';
  v_columns text;
  v_values text;
  v_venue public.venues;
  v_contact_name text := nullif(trim(p_contact_name), '');
  v_contact_mobile text := nullif(trim(p_contact_mobile), '');
  v_contact_email text := nullif(lower(trim(p_contact_email)), '');
  v_category_id uuid;
  v_film_category_id uuid;
  v_film_only boolean;
begin
  if v_uploader_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if jsonb_typeof(p_venue) is distinct from 'object' then
    raise exception 'Venue payload must be an object' using errcode = '22023';
  end if;

  if public.has_role(v_uploader_id, 'admin') then
    if v_owner_admin_id is distinct from v_uploader_id then
      raise exception 'Admins can import only into their own account' using errcode = '42501';
    end if;
  elsif not exists (
    select 1
    from public.excel_upload_memberships as membership
    where membership.uploader_id = v_uploader_id
      and membership.owner_admin_id = v_owner_admin_id
      and membership.active
  ) then
    raise exception 'Excel upload access is not active for this account'
      using errcode = '42501';
  end if;

  if length(coalesce(v_contact_name, '')) > 200
     or length(coalesce(v_contact_mobile, '')) > 40
     or length(coalesce(v_contact_email, '')) > 254
     or (v_contact_email is not null
         and v_contact_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then
    raise exception 'Property contact details must be valid when provided'
      using errcode = '22023';
  end if;

  if jsonb_typeof(p_venue -> 'name') is distinct from 'string'
     or jsonb_typeof(p_venue -> 'slug') is distinct from 'string'
     or jsonb_typeof(p_venue -> 'category') is distinct from 'string'
     or jsonb_typeof(p_venue -> 'city') is distinct from 'string'
     or jsonb_typeof(p_venue -> 'state') is distinct from 'string'
     or jsonb_typeof(p_venue -> 'address') is distinct from 'string'
     or (p_venue ? 'area' and jsonb_typeof(p_venue -> 'area') not in ('string', 'null'))
     or (p_venue ? 'pincode' and jsonb_typeof(p_venue -> 'pincode') not in ('string', 'null'))
     or (p_venue ? 'gst_number' and jsonb_typeof(p_venue -> 'gst_number') not in ('string', 'null'))
     or (p_venue ? 'description' and jsonb_typeof(p_venue -> 'description') not in ('string', 'null'))
     or (p_venue ? 'film_category' and jsonb_typeof(p_venue -> 'film_category') not in ('string', 'null'))
     or length(trim(coalesce(p_venue ->> 'name', ''))) not between 2 and 120
     or length(trim(coalesce(p_venue ->> 'slug', ''))) not between 1 and 120
     or length(trim(coalesce(p_venue ->> 'city', ''))) not between 1 and 120
     or length(trim(coalesce(p_venue ->> 'state', ''))) not between 1 and 120
     or length(trim(coalesce(p_venue ->> 'address', ''))) not between 5 and 240
     or length(coalesce(p_venue ->> 'area', '')) > 120
     or length(coalesce(p_venue ->> 'pincode', '')) > 6
     or (nullif(trim(p_venue ->> 'pincode'), '') is not null
         and (p_venue ->> 'pincode') !~ '^[1-9][0-9]{5}$')
     or length(coalesce(p_venue ->> 'gst_number', '')) > 20
     or length(coalesce(p_venue ->> 'description', '')) > 600
     or jsonb_typeof(p_venue -> 'suitable_for') is distinct from 'array'
     or jsonb_array_length(p_venue -> 'suitable_for') not between 1 and 2
     or jsonb_typeof(p_venue -> 'subcategory') is distinct from 'array'
     or jsonb_typeof(p_venue -> 'film_subcategory') is distinct from 'array'
     or jsonb_typeof(p_venue -> 'amenities') is distinct from 'array'
     or jsonb_typeof(p_venue -> 'booking_purposes') is distinct from 'array'
     or jsonb_typeof(p_venue -> 'booking_restrictions') is distinct from 'array'
     or jsonb_typeof(p_venue -> 'photos') is distinct from 'array'
     or jsonb_array_length(p_venue -> 'subcategory') > 50
     or jsonb_array_length(p_venue -> 'film_subcategory') > 50
     or jsonb_array_length(p_venue -> 'amenities') > 50
     or jsonb_array_length(p_venue -> 'booking_purposes') > 50
     or jsonb_array_length(p_venue -> 'booking_restrictions') > 8
     or jsonb_array_length(p_venue -> 'photos') <> 0 then
    raise exception 'Venue import payload is invalid' using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_venue -> 'suitable_for') as item(value)
    where jsonb_typeof(item.value) <> 'string'
       or item.value #>> '{}' not in ('Venue Bookings', 'Film Shooting Locations')
  ) or exists (
    select 1
    from jsonb_array_elements(p_venue -> 'suitable_for') as item(value)
    group by item.value
    having count(*) > 1
  ) or exists (
    select 1
    from jsonb_array_elements(
      (p_venue -> 'subcategory') || (p_venue -> 'film_subcategory')
      || (p_venue -> 'amenities') || (p_venue -> 'booking_purposes')
      || (p_venue -> 'booking_restrictions')
    ) as item(value)
    where jsonb_typeof(item.value) <> 'string'
       or length(item.value #>> '{}') > 120
       or length(trim(item.value #>> '{}')) = 0
  ) then
    raise exception 'Venue import arrays contain invalid values' using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_array_elements_text(p_venue -> 'booking_restrictions') as item(value)
    where item.value not in (
      'No night shoots', 'No alcohol', 'No loud music', 'No weddings',
      'No parties', 'No overnight stay', 'No large crews', 'Other restrictions'
    )
  ) then
    raise exception 'Venue import contains an unsupported booking restriction'
      using errcode = '22023';
  end if;

  v_film_only := ((p_venue -> 'suitable_for') ? 'Film Shooting Locations')
    and not ((p_venue -> 'suitable_for') ? 'Venue Bookings');

  select category.id into v_category_id
  from public.venue_categories as category
  where category.slug = p_venue ->> 'category'
    and category.kind = case when v_film_only then 'film' else 'venue' end;
  if v_category_id is null then
    raise exception 'Venue import category is invalid' using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_array_elements_text(p_venue -> 'subcategory') as item(value)
    where not exists (
      select 1 from public.venue_subcategories as subcategory
      where subcategory.category_id = v_category_id
        and lower(subcategory.name) = lower(item.value)
    )
  ) then
    raise exception 'Venue import subcategory is invalid' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.venue_locations as state
    join public.venue_locations as city
      on city.state_id = state.id and city.kind = 'city'
    where state.kind = 'state'
      and lower(state.name) = lower(trim(p_venue ->> 'state'))
      and lower(city.name) = lower(trim(p_venue ->> 'city'))
  ) then
    raise exception 'Venue import city or state is invalid' using errcode = '22023';
  end if;

  if (p_venue -> 'suitable_for') ? 'Film Shooting Locations' then
    select category.id into v_film_category_id
    from public.venue_categories as category
    where category.slug = p_venue ->> 'film_category'
      and category.kind = 'film';
    if v_film_category_id is null or exists (
      select 1
      from jsonb_array_elements_text(p_venue -> 'film_subcategory') as item(value)
      where not exists (
        select 1 from public.venue_subcategories as subcategory
        where subcategory.category_id = v_film_category_id
          and lower(subcategory.name) = lower(item.value)
      )
    ) then
      raise exception 'Venue import film category is invalid' using errcode = '22023';
    end if;
  elsif jsonb_array_length(p_venue -> 'film_subcategory') > 0
     or nullif(trim(p_venue ->> 'film_category'), '') is not null then
    raise exception 'Film details require a film listing purpose' using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_array_elements_text(p_venue -> 'amenities') as item(value)
    where not exists (
      select 1 from public.venue_amenities as amenity
      where lower(amenity.name) = lower(item.value)
    )
  ) or exists (
    select 1
    from jsonb_array_elements_text(p_venue -> 'booking_purposes') as item(value)
    where not exists (
      select 1 from public.venue_purposes as purpose
      where lower(purpose.name) = lower(item.value)
    )
  ) then
    raise exception 'Venue import amenities or booking purposes are invalid'
      using errcode = '22023';
  end if;

  select coalesce(profile.full_name, ''), coalesce(profile.email, '')
  into v_uploader_name, v_uploader_email
  from public.profiles as profile
  where profile.id = v_uploader_id;
  v_uploader_name := coalesce(v_uploader_name, '');
  v_uploader_email := coalesce(v_uploader_email, auth.jwt() ->> 'email', '');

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
    and attribute.attname = any (array[
      'name', 'slug', 'category', 'subcategory', 'film_category',
      'film_subcategory', 'city', 'state', 'area', 'pincode', 'address',
      'description', 'gst_number', 'amenities', 'suitable_for',
      'booking_purposes', 'booking_restrictions', 'photos'
    ]);

  if v_columns is null then
    raise exception 'Venue payload has no importable fields' using errcode = '22023';
  end if;

  execute format(
    'insert into public.venues (owner_id, status, %s)
     select $2, ''pending'', %s
     returning *',
    v_columns,
    v_values
  )
  using p_venue, v_owner_admin_id
  into v_venue;

  insert into public.venue_owner_contacts (
    venue_id, owner_id, contact_name, contact_mobile, contact_email
  ) values (
    v_venue.id, v_owner_admin_id, v_contact_name, v_contact_mobile, v_contact_email
  );

  insert into public.excel_venue_imports (
    venue_id, owner_admin_id, uploader_id, uploader_name, uploader_email,
    property_code, venue_name, city, state
  ) values (
    v_venue.id, v_owner_admin_id, v_uploader_id, v_uploader_name, v_uploader_email,
    v_venue.property_code, v_venue.name, v_venue.city, v_venue.state
  );

  return next v_venue;
end;
$$;

revoke all on function public.create_excel_import_venue(uuid, jsonb, text, text, text)
  from public, anon;
grant execute on function public.create_excel_import_venue(uuid, jsonb, text, text, text)
  to authenticated;

create or replace function public.get_excel_upload_activity(p_days integer default 30)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin_id uuid := auth.uid();
  v_days integer := greatest(7, least(coalesce(p_days, 30), 90));
begin
  if v_admin_id is null or not public.has_role(v_admin_id, 'admin') then
    raise exception 'Only admins can view Excel upload activity' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'total_uploads', (
      select count(*) from public.excel_venue_imports
      where owner_admin_id = v_admin_id
    ),
    'by_member', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'uploader_id', activity.uploader_id,
          'full_name', activity.uploader_name,
          'email', activity.uploader_email,
          'uploads', activity.uploads
        )
        order by activity.uploads desc, activity.uploader_name
      )
      from (
        select uploader_id, uploader_name, uploader_email, count(*) as uploads
        from public.excel_venue_imports
        where owner_admin_id = v_admin_id
        group by uploader_id, uploader_name, uploader_email
      ) as activity
    ), '[]'::jsonb),
    'by_day', coalesce((
      select jsonb_agg(
        jsonb_build_object('date', days.day::date, 'uploads', coalesce(activity.uploads, 0))
        order by days.day
      )
      from generate_series(
        current_date - (v_days - 1),
        current_date,
        interval '1 day'
      ) as days(day)
      left join (
        select created_at::date as day, count(*) as uploads
        from public.excel_venue_imports
        where owner_admin_id = v_admin_id
          and created_at >= current_date - (v_days - 1)
        group by created_at::date
      ) as activity on activity.day = days.day::date
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_excel_upload_activity(integer) from public, anon;
grant execute on function public.get_excel_upload_activity(integer) to authenticated;
