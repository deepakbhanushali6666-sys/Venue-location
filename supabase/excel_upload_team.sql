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

create table if not exists public.excel_venue_import_batches (
  id uuid primary key default gen_random_uuid(),
  owner_admin_id uuid not null references auth.users(id),
  uploader_id uuid references auth.users(id) on delete set null,
  uploader_name text not null default '',
  uploader_email text not null default '',
  total_rows integer not null check (total_rows between 1 and 1000),
  imported_rows integer not null default 0 check (imported_rows between 0 and total_rows),
  status text not null default 'processing'
    check (status in ('processing', 'pending_approval', 'incomplete', 'approved')),
  created_at timestamptz not null default now(),
  finalized_at timestamptz,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz
);

create index if not exists idx_excel_venue_import_batches_owner_created
  on public.excel_venue_import_batches(owner_admin_id, created_at desc);

alter table public.excel_venue_imports
  add column if not exists batch_id uuid
  references public.excel_venue_import_batches(id) on delete set null;

create index if not exists idx_excel_venue_imports_batch
  on public.excel_venue_imports(batch_id, created_at);

create table if not exists public.excel_verification_assignments (
  batch_id uuid primary key references public.excel_venue_import_batches(id) on delete cascade,
  owner_admin_id uuid not null references auth.users(id),
  verifier_id uuid not null references auth.users(id) on delete cascade,
  assigned_by uuid not null references auth.users(id),
  active boolean not null default true,
  assigned_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_excel_verification_assignments_verifier
  on public.excel_verification_assignments(verifier_id, active);

create table if not exists public.excel_verification_assignment_events (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.excel_venue_import_batches(id) on delete cascade,
  owner_admin_id uuid not null references auth.users(id),
  actor_id uuid references auth.users(id) on delete set null,
  previous_verifier_id uuid references auth.users(id) on delete set null,
  verifier_id uuid references auth.users(id) on delete set null,
  action text not null check (action in ('assigned', 'reassigned', 'revoked')),
  created_at timestamptz not null default now()
);

create index if not exists idx_excel_verification_assignment_events_batch
  on public.excel_verification_assignment_events(batch_id, created_at desc);

create table if not exists public.excel_verification_contact_edits (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid references public.excel_venue_import_batches(id) on delete set null,
  venue_id uuid references public.venues(id) on delete set null,
  property_code text not null default '',
  venue_name text not null default '',
  owner_admin_id uuid not null references auth.users(id),
  uploader_id uuid references auth.users(id) on delete set null,
  uploader_name text not null default '',
  uploader_email text not null default '',
  verifier_id uuid references auth.users(id) on delete set null,
  verifier_name text not null default '',
  verifier_email text not null default '',
  old_contact_name text,
  old_contact_mobile text,
  old_contact_email text,
  new_contact_name text,
  new_contact_mobile text,
  new_contact_email text,
  created_at timestamptz not null default now()
);

alter table public.excel_verification_contact_edits
  alter column batch_id drop not null;
alter table public.excel_verification_contact_edits
  drop constraint if exists excel_verification_contact_edits_batch_id_fkey;
alter table public.excel_verification_contact_edits
  add constraint excel_verification_contact_edits_batch_id_fkey
  foreign key (batch_id)
  references public.excel_venue_import_batches(id)
  on delete set null;

create index if not exists idx_excel_verification_contact_edits_batch
  on public.excel_verification_contact_edits(batch_id, created_at desc);

alter table public.excel_venue_import_batches enable row level security;
alter table public.excel_verification_assignments enable row level security;
alter table public.excel_verification_assignment_events enable row level security;
alter table public.excel_verification_contact_edits enable row level security;

drop policy if exists "Admins can view their Excel import batches"
  on public.excel_venue_import_batches;
create policy "Admins can view their Excel import batches"
  on public.excel_venue_import_batches for select to authenticated
  using (
    owner_admin_id = auth.uid()
    and public.has_role(auth.uid(), 'admin')
  );

drop policy if exists "Verifiers can view assigned Excel import batches"
  on public.excel_venue_import_batches;
create policy "Verifiers can view assigned Excel import batches"
  on public.excel_venue_import_batches for select to authenticated
  using (
    exists (
      select 1 from public.excel_verification_assignments assignment
      where assignment.batch_id = id
        and assignment.verifier_id = auth.uid()
        and assignment.active
    )
  );

drop policy if exists "Admins can view their verification assignments"
  on public.excel_verification_assignments;
create policy "Admins can view their verification assignments"
  on public.excel_verification_assignments for select to authenticated
  using (
    owner_admin_id = auth.uid()
    and public.has_role(auth.uid(), 'admin')
  );

drop policy if exists "Verifiers can view their assignments"
  on public.excel_verification_assignments;
create policy "Verifiers can view their assignments"
  on public.excel_verification_assignments for select to authenticated
  using (verifier_id = auth.uid());

drop policy if exists "Admins can view assignment history"
  on public.excel_verification_assignment_events;
create policy "Admins can view assignment history"
  on public.excel_verification_assignment_events for select to authenticated
  using (
    owner_admin_id = auth.uid()
    and public.has_role(auth.uid(), 'admin')
  );

drop policy if exists "Verifiers can view their assignment history"
  on public.excel_verification_assignment_events;

drop policy if exists "Admins can view contact verification edits"
  on public.excel_verification_contact_edits;
create policy "Admins can view contact verification edits"
  on public.excel_verification_contact_edits for select to authenticated
  using (
    owner_admin_id = auth.uid()
    and public.has_role(auth.uid(), 'admin')
  );

drop policy if exists "Verifiers can view edits for active assignments"
  on public.excel_verification_contact_edits;
create policy "Verifiers can view edits for active assignments"
  on public.excel_verification_contact_edits for select to authenticated
  using (
    verifier_id = auth.uid()
    and exists (
      select 1 from public.excel_verification_assignments assignment
      where assignment.batch_id = excel_verification_contact_edits.batch_id
        and assignment.verifier_id = auth.uid()
        and assignment.active
    )
  );

drop policy if exists "Verifiers can view assigned Excel venue imports"
  on public.excel_venue_imports;
create policy "Verifiers can view assigned Excel venue imports"
  on public.excel_venue_imports for select to authenticated
  using (
    batch_id is not null
    and exists (
      select 1 from public.excel_verification_assignments assignment
      where assignment.batch_id = excel_venue_imports.batch_id
        and assignment.verifier_id = auth.uid()
        and assignment.active
    )
  );

grant select on public.excel_venue_import_batches to authenticated;
grant select on public.excel_verification_assignments to authenticated;
grant select on public.excel_verification_assignment_events to authenticated;
grant select on public.excel_verification_contact_edits to authenticated;

create or replace function public.create_excel_import_batch(
  p_owner_admin_id uuid,
  p_total_rows integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uploader_id uuid := auth.uid();
  v_uploader_name text := '';
  v_uploader_email text := '';
  v_batch_id uuid;
begin
  if v_uploader_id is null or p_total_rows is null or p_total_rows not between 1 and 1000 then
    raise exception 'A valid upload account and row count are required'
      using errcode = '22023';
  end if;

  if public.has_role(v_uploader_id, 'admin') then
    if p_owner_admin_id is distinct from v_uploader_id then
      raise exception 'Admins can import only into their own account' using errcode = '42501';
    end if;
  elsif not exists (
    select 1 from public.excel_upload_memberships membership
    where membership.uploader_id = v_uploader_id
      and membership.owner_admin_id = p_owner_admin_id
      and membership.active
  ) then
    raise exception 'Excel upload access is not active for this account'
      using errcode = '42501';
  end if;

  select coalesce(profile.full_name, ''), coalesce(profile.email, '')
  into v_uploader_name, v_uploader_email
  from public.profiles profile
  where profile.id = v_uploader_id;

  insert into public.excel_venue_import_batches (
    owner_admin_id, uploader_id, uploader_name, uploader_email, total_rows
  ) values (
    p_owner_admin_id, v_uploader_id, coalesce(v_uploader_name, ''),
    coalesce(v_uploader_email, auth.jwt() ->> 'email', ''), p_total_rows
  )
  returning id into v_batch_id;

  return v_batch_id;
end;
$$;

revoke all on function public.create_excel_import_batch(uuid, integer) from public, anon;
grant execute on function public.create_excel_import_batch(uuid, integer) to authenticated;

create or replace function public.finalize_excel_import_batch(p_batch_id uuid)
returns public.excel_venue_import_batches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch public.excel_venue_import_batches;
  v_imported_rows integer;
begin
  select * into v_batch
  from public.excel_venue_import_batches
  where id = p_batch_id
  for update;
  if not found then
    raise exception 'Excel import batch not found' using errcode = 'P0002';
  end if;
  if not (
    (v_batch.owner_admin_id = auth.uid() and public.has_role(auth.uid(), 'admin'))
    or v_batch.uploader_id = auth.uid()
  ) then
    raise exception 'You cannot finalize this Excel import batch' using errcode = '42501';
  end if;
  if v_batch.uploader_id is distinct from auth.uid()
     and v_batch.created_at > now() - interval '30 minutes' then
    raise exception 'Wait 30 minutes before recovering an interrupted batch'
      using errcode = '55000';
  end if;
  if v_batch.status <> 'processing' then
    return v_batch;
  end if;

  select count(*)::integer into v_imported_rows
  from public.excel_venue_imports
  where batch_id = p_batch_id;

  update public.excel_venue_import_batches
  set imported_rows = v_imported_rows,
      status = case when v_imported_rows = total_rows then 'pending_approval' else 'incomplete' end,
      finalized_at = now()
  where id = p_batch_id
  returning * into v_batch;
  return v_batch;
end;
$$;

revoke all on function public.finalize_excel_import_batch(uuid) from public, anon;
grant execute on function public.finalize_excel_import_batch(uuid) to authenticated;

create or replace function public.approve_excel_import_batch(p_batch_id uuid)
returns public.excel_venue_import_batches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch public.excel_venue_import_batches;
  v_venue_count integer;
  v_invalid_status_count integer;
  v_duplicate_venue_ids uuid[] := '{}'::uuid[];
  v_duplicate_count integer := 0;
  v_remaining_count integer := 0;
begin
  perform pg_advisory_xact_lock(hashtext('excel-import-batch-approval-duplicates'), 0);

  select * into v_batch
  from public.excel_venue_import_batches
  where id = p_batch_id
  for update;
  if not found or v_batch.owner_admin_id <> auth.uid()
     or not public.has_role(auth.uid(), 'admin') then
    raise exception 'Excel import batch not found' using errcode = '42501';
  end if;
  if v_batch.status <> 'pending_approval'
     or v_batch.imported_rows <> v_batch.total_rows then
    raise exception 'Only a complete batch can be approved' using errcode = '22023';
  end if;

  perform venue.id
  from public.excel_venue_imports imported
  join public.venues venue on venue.id = imported.venue_id
  where imported.batch_id = p_batch_id
  for update of venue;

  select count(*)::integer,
         count(*) filter (
           where venue.status not in ('pending', 'approved')
         )::integer
  into v_venue_count, v_invalid_status_count
  from public.excel_venue_imports imported
  join public.venues venue on venue.id = imported.venue_id
  where imported.batch_id = p_batch_id;

  if v_venue_count <> v_batch.total_rows then
    raise exception 'Every property in the batch must still exist'
      using errcode = '22023';
  end if;
  if v_invalid_status_count > 0 then
    raise exception 'Every property in the batch must be pending or already approved'
      using errcode = '22023';
  end if;

  with batch_venues as (
    select
      imported.venue_id,
      imported.property_code,
      imported.created_at,
      venue.status::text as status,
      lower(regexp_replace(
        btrim(coalesce(venue.name, '')), '[[:space:]]+', ' ', 'g'
      )) as name_key,
      lower(regexp_replace(
        btrim(coalesce(venue.city, '')), '[[:space:]]+', ' ', 'g'
      )) as city_key,
      lower(regexp_replace(
        btrim(coalesce(venue.state, '')), '[[:space:]]+', ' ', 'g'
      )) as state_key,
      lower(regexp_replace(
        btrim(coalesce(venue.address, '')), '[[:space:]]+', ' ', 'g'
      )) as address_key
    from public.excel_venue_imports imported
    join public.venues venue on venue.id = imported.venue_id
    where imported.batch_id = p_batch_id
  ),
  duplicate_venue_ids as (
    select candidate.venue_id
    from batch_venues candidate
    where candidate.status = 'pending'
      and (
        exists (
          select 1
          from public.venues existing
          where existing.id <> candidate.venue_id
            and lower(regexp_replace(
              btrim(coalesce(existing.name, '')), '[[:space:]]+', ' ', 'g'
            )) = candidate.name_key
            and lower(regexp_replace(
              btrim(coalesce(existing.city, '')), '[[:space:]]+', ' ', 'g'
            )) = candidate.city_key
            and lower(regexp_replace(
              btrim(coalesce(existing.state, '')), '[[:space:]]+', ' ', 'g'
            )) = candidate.state_key
            and lower(regexp_replace(
              btrim(coalesce(existing.address, '')), '[[:space:]]+', ' ', 'g'
            )) = candidate.address_key
            and not exists (
              select 1
              from public.excel_venue_imports batch_import
              where batch_import.batch_id = p_batch_id
                and batch_import.venue_id = existing.id
            )
        )
        or exists (
          select 1
          from batch_venues earlier
          where earlier.venue_id <> candidate.venue_id
            and earlier.name_key = candidate.name_key
            and earlier.city_key = candidate.city_key
            and earlier.state_key = candidate.state_key
            and earlier.address_key = candidate.address_key
            and (
              earlier.status = 'approved'
              or (
                earlier.status = 'pending'
                and (earlier.created_at, earlier.property_code, earlier.venue_id)
                  < (candidate.created_at, candidate.property_code, candidate.venue_id)
              )
            )
        )
      )
  )
  select coalesce(array_agg(venue_id), '{}'::uuid[])
  into v_duplicate_venue_ids
  from duplicate_venue_ids;

  v_duplicate_count := coalesce(array_length(v_duplicate_venue_ids, 1), 0);
  if v_duplicate_count > 0 then
    delete from public.audit_log
    where entity_type = 'venue'
      and entity_id = any(v_duplicate_venue_ids);

    delete from public.excel_verification_contact_edits
    where venue_id = any(v_duplicate_venue_ids);

    delete from public.excel_venue_imports
    where batch_id = p_batch_id
      and venue_id = any(v_duplicate_venue_ids);

    delete from public.venues
    where id = any(v_duplicate_venue_ids)
      and status = 'pending';
  end if;

  v_remaining_count := v_venue_count - v_duplicate_count;

  update public.venues venue
  set status = 'approved'
  from public.excel_venue_imports imported
  where imported.batch_id = p_batch_id
    and imported.venue_id = venue.id
    and venue.status = 'pending';

  update public.excel_venue_import_batches
  set status = 'approved',
      imported_rows = v_remaining_count,
      approved_by = auth.uid(),
      approved_at = now()
  where id = p_batch_id
  returning * into v_batch;
  return v_batch;
end;
$$;

revoke all on function public.approve_excel_import_batch(uuid) from public, anon;
grant execute on function public.approve_excel_import_batch(uuid) to authenticated;

create or replace function public.assign_excel_batch_verifier(
  p_batch_id uuid,
  p_verifier_id uuid
)
returns public.excel_verification_assignments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch public.excel_venue_import_batches;
  v_existing public.excel_verification_assignments;
  v_assignment public.excel_verification_assignments;
begin
  if not public.has_role(auth.uid(), 'admin') then
    raise exception 'Only admins can assign verification work' using errcode = '42501';
  end if;

  select * into v_batch
  from public.excel_venue_import_batches
  where id = p_batch_id and owner_admin_id = auth.uid()
  for update;
  if not found or v_batch.status not in ('pending_approval', 'approved') then
    raise exception 'A completed import batch was not found' using errcode = 'P0002';
  end if;
  if p_verifier_id = v_batch.owner_admin_id
     or not exists (select 1 from public.profiles where id = p_verifier_id) then
    raise exception 'Select a valid verifier account' using errcode = '22023';
  end if;
  if public.has_role(p_verifier_id, 'admin') or public.has_role(p_verifier_id, 'team') then
    raise exception 'Admin and Team role accounts cannot be added as scoped verifiers'
      using errcode = '22023';
  end if;

  select * into v_existing
  from public.excel_verification_assignments
  where batch_id = p_batch_id
  for update;

  insert into public.excel_verification_assignments (
    batch_id, owner_admin_id, verifier_id, assigned_by, active, assigned_at, updated_at
  ) values (
    p_batch_id, auth.uid(), p_verifier_id, auth.uid(), true, now(), now()
  )
  on conflict (batch_id) do update set
    owner_admin_id = excluded.owner_admin_id,
    verifier_id = excluded.verifier_id,
    assigned_by = excluded.assigned_by,
    active = true,
    assigned_at = now(),
    updated_at = now()
  returning * into v_assignment;

  insert into public.excel_verification_assignment_events (
    batch_id, owner_admin_id, actor_id, previous_verifier_id, verifier_id, action
  ) values (
    p_batch_id, auth.uid(), auth.uid(),
    case when v_existing.active then v_existing.verifier_id else null end,
    p_verifier_id,
    case
      when v_existing.batch_id is null or not v_existing.active then 'assigned'
      else 'reassigned'
    end
  );
  return v_assignment;
end;
$$;

revoke all on function public.assign_excel_batch_verifier(uuid, uuid) from public, anon;
grant execute on function public.assign_excel_batch_verifier(uuid, uuid) to authenticated;

create or replace function public.revoke_excel_batch_verifier(p_batch_id uuid)
returns public.excel_verification_assignments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_assignment public.excel_verification_assignments;
begin
  if not public.has_role(auth.uid(), 'admin') then
    raise exception 'Only admins can revoke verification access' using errcode = '42501';
  end if;

  update public.excel_verification_assignments
  set active = false, updated_at = now()
  where batch_id = p_batch_id
    and owner_admin_id = auth.uid()
    and active
  returning * into v_assignment;
  if not found then
    raise exception 'Active verification assignment was not found' using errcode = 'P0002';
  end if;

  insert into public.excel_verification_assignment_events (
    batch_id, owner_admin_id, actor_id, previous_verifier_id, verifier_id, action
  ) values (
    p_batch_id, auth.uid(), auth.uid(), v_assignment.verifier_id, null, 'revoked'
  );
  return v_assignment;
end;
$$;

revoke all on function public.revoke_excel_batch_verifier(uuid) from public, anon;
grant execute on function public.revoke_excel_batch_verifier(uuid) to authenticated;

drop function if exists public.get_excel_verification_batch_properties(uuid);

create or replace function public.get_excel_verification_batch_properties(p_batch_id uuid)
returns table (
  venue_id uuid,
  property_code text,
  venue_name text,
  city text,
  state text,
  status text,
  category text,
  subcategory text[],
  film_category text,
  film_subcategory text[],
  area text,
  pincode text,
  address text,
  gst_number text,
  description text,
  amenities text[],
  suitable_for text[],
  booking_purposes text[],
  booking_restrictions text[],
  contact_name text,
  contact_mobile text,
  contact_email text,
  uploader_id uuid,
  uploader_name text,
  uploader_email text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.excel_venue_import_batches batch
    where batch.id = p_batch_id
      and (
        (batch.owner_admin_id = auth.uid() and public.has_role(auth.uid(), 'admin'))
        or exists (
          select 1 from public.excel_verification_assignments assignment
          where assignment.batch_id = batch.id
            and assignment.verifier_id = auth.uid()
            and assignment.active
        )
      )
  ) then
    raise exception 'Verification batch not found or access is revoked' using errcode = '42501';
  end if;

  return query
  select venue.id, imported.property_code, venue.name,
         venue.city, venue.state, venue.status::text,
         venue.category, venue.subcategory, venue.film_category, venue.film_subcategory,
         venue.area, venue.pincode, venue.address, venue.gst_number, venue.description,
         venue.amenities, venue.suitable_for, venue.booking_purposes, venue.booking_restrictions,
         contact.contact_name, contact.contact_mobile, contact.contact_email,
         imported.uploader_id, imported.uploader_name, imported.uploader_email
  from public.excel_venue_imports imported
  join public.venues venue on venue.id = imported.venue_id
  left join public.venue_owner_contacts contact on contact.venue_id = venue.id
  where imported.batch_id = p_batch_id
  order by imported.created_at, imported.property_code;
end;
$$;

revoke all on function public.get_excel_verification_batch_properties(uuid) from public, anon;
grant execute on function public.get_excel_verification_batch_properties(uuid) to authenticated;

create or replace function public.update_excel_verification_contact(
  p_batch_id uuid,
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
  v_batch public.excel_venue_import_batches;
  v_import public.excel_venue_imports;
  v_assignment public.excel_verification_assignments;
  v_venue public.venues;
  v_profile public.profiles;
  v_old public.venue_owner_contacts;
  v_name text := nullif(trim(p_contact_name), '');
  v_mobile text := nullif(trim(p_contact_mobile), '');
  v_email text := nullif(lower(trim(p_contact_email)), '');
begin
  select * into v_batch
  from public.excel_venue_import_batches
  where id = p_batch_id;
  if not found then
    raise exception 'Verification batch not found' using errcode = 'P0002';
  end if;

  if v_batch.owner_admin_id = auth.uid() and public.has_role(auth.uid(), 'admin') then
    null;
  else
    select * into v_assignment
    from public.excel_verification_assignments assignment
    where assignment.batch_id = p_batch_id
      and assignment.owner_admin_id = v_batch.owner_admin_id
      and assignment.verifier_id = auth.uid()
      and assignment.active
    for share;
    if not found then
      raise exception 'Contact editing access for this batch is not active'
        using errcode = '42501';
    end if;
    if v_batch.status not in ('pending_approval', 'approved') then
      raise exception 'Contact editing is available only for complete batches'
        using errcode = '42501';
    end if;
  end if;

  if length(coalesce(v_name, '')) > 200
     or length(coalesce(v_mobile, '')) > 40
     or length(coalesce(v_email, '')) > 254
     or (v_email is not null and v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then
    raise exception 'Property contact details must be valid when provided'
      using errcode = '22023';
  end if;

  select * into v_import
  from public.excel_venue_imports
  where batch_id = p_batch_id and venue_id = p_venue_id;
  if not found then
    raise exception 'Property is not part of this Excel batch' using errcode = '42501';
  end if;

  select * into v_venue
  from public.venues
  where id = p_venue_id and owner_id = v_batch.owner_admin_id
  for update;
  if not found then
    raise exception 'Imported property was not found' using errcode = 'P0002';
  end if;

  select * into v_old
  from public.venue_owner_contacts
  where venue_id = p_venue_id
  for update;
  select * into v_profile from public.profiles where id = auth.uid();

  insert into public.venue_owner_contacts (
    venue_id, owner_id, contact_name, contact_mobile, contact_email, updated_at
  ) values (
    p_venue_id, v_batch.owner_admin_id, v_name, v_mobile, v_email, now()
  )
  on conflict (venue_id) do update set
    owner_id = excluded.owner_id,
    contact_name = excluded.contact_name,
    contact_mobile = excluded.contact_mobile,
    contact_email = excluded.contact_email,
    updated_at = now();

  insert into public.excel_verification_contact_edits (
    batch_id, venue_id, property_code, venue_name, owner_admin_id,
    uploader_id, uploader_name, uploader_email,
    verifier_id, verifier_name, verifier_email,
    old_contact_name, old_contact_mobile, old_contact_email,
    new_contact_name, new_contact_mobile, new_contact_email
  ) values (
    p_batch_id, p_venue_id, v_import.property_code, v_import.venue_name, v_batch.owner_admin_id,
    v_import.uploader_id, v_import.uploader_name, v_import.uploader_email,
    auth.uid(), coalesce(v_profile.full_name, ''), coalesce(v_profile.email, auth.jwt() ->> 'email', ''),
    v_old.contact_name, v_old.contact_mobile, v_old.contact_email,
    v_name, v_mobile, v_email
  );

  insert into public.audit_log (
    actor_id, action, entity_type, entity_id, entity_label, from_value, to_value
  ) values (
    auth.uid(), 'excel_verification_contact_updated', 'venue', p_venue_id,
    v_import.property_code || ' · ' || v_import.venue_name,
    v_import.uploader_name, coalesce(v_profile.full_name, 'Verifier')
  );

  return jsonb_build_object(
    'venue_id', p_venue_id,
    'contact_name', v_name,
    'contact_mobile', v_mobile,
    'contact_email', v_email
  );
end;
$$;

revoke all on function public.update_excel_verification_contact(uuid, uuid, text, text, text)
  from public, anon;
grant execute on function public.update_excel_verification_contact(uuid, uuid, text, text, text)
  to authenticated;

create or replace function public.update_excel_verification_listing(
  p_batch_id uuid,
  p_venue_id uuid,
  p_listing jsonb
)
returns public.venues
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch public.excel_venue_import_batches;
  v_assignment public.excel_verification_assignments;
  v_import public.excel_venue_imports;
  v_old_venue public.venues;
  v_venue public.venues;
begin
  select * into v_batch
  from public.excel_venue_import_batches
  where id = p_batch_id
  for share;
  if not found then
    raise exception 'Verification batch not found' using errcode = 'P0002';
  end if;

  if v_batch.owner_admin_id = auth.uid() and public.has_role(auth.uid(), 'admin') then
    null;
  else
    select * into v_assignment
    from public.excel_verification_assignments assignment
    where assignment.batch_id = p_batch_id
      and assignment.owner_admin_id = v_batch.owner_admin_id
      and assignment.verifier_id = auth.uid()
      and assignment.active
    for share;
    if not found then
      raise exception 'Listing editing access for this batch is not active'
        using errcode = '42501';
    end if;
    if v_batch.status not in ('pending_approval', 'approved') then
      raise exception 'Listing editing is available only for complete batches'
        using errcode = '42501';
    end if;
  end if;

  if jsonb_typeof(p_listing) is distinct from 'object'
     or jsonb_typeof(p_listing -> 'name') is distinct from 'string'
     or jsonb_typeof(p_listing -> 'category') is distinct from 'string'
     or jsonb_typeof(p_listing -> 'subcategory') is distinct from 'array'
     or jsonb_typeof(p_listing -> 'film_category') is distinct from 'string'
     or jsonb_typeof(p_listing -> 'film_subcategory') is distinct from 'array'
     or jsonb_typeof(p_listing -> 'city') is distinct from 'string'
     or jsonb_typeof(p_listing -> 'state') is distinct from 'string'
     or jsonb_typeof(p_listing -> 'area') is distinct from 'string'
     or jsonb_typeof(p_listing -> 'pincode') is distinct from 'string'
     or jsonb_typeof(p_listing -> 'address') is distinct from 'string'
     or jsonb_typeof(p_listing -> 'gst_number') is distinct from 'string'
     or jsonb_typeof(p_listing -> 'description') is distinct from 'string'
     or jsonb_typeof(p_listing -> 'amenities') is distinct from 'array'
     or jsonb_typeof(p_listing -> 'suitable_for') is distinct from 'array'
     or jsonb_typeof(p_listing -> 'booking_purposes') is distinct from 'array'
     or jsonb_typeof(p_listing -> 'booking_restrictions') is distinct from 'array'
     or length(p_listing ->> 'name') > 120
     or length(p_listing ->> 'category') > 120
     or length(p_listing ->> 'film_category') > 120
     or length(p_listing ->> 'city') > 120
     or length(p_listing ->> 'state') > 120
     or length(p_listing ->> 'area') > 120
     or length(p_listing ->> 'pincode') > 6
     or (p_listing ->> 'pincode' <> ''
         and (p_listing ->> 'pincode') !~ '^[1-9][0-9]{5}$')
     or length(p_listing ->> 'address') > 240
     or length(p_listing ->> 'gst_number') > 20
     or length(p_listing ->> 'description') > 600
     or jsonb_array_length(p_listing -> 'subcategory') > 50
     or jsonb_array_length(p_listing -> 'film_subcategory') > 50
     or jsonb_array_length(p_listing -> 'amenities') > 50
     or jsonb_array_length(p_listing -> 'suitable_for') > 2
     or jsonb_array_length(p_listing -> 'booking_purposes') > 50
     or jsonb_array_length(p_listing -> 'booking_restrictions') > 8 then
    raise exception 'Listing details are invalid or exceed the allowed limits'
      using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(
      (p_listing -> 'subcategory') || (p_listing -> 'film_subcategory')
      || (p_listing -> 'amenities') || (p_listing -> 'suitable_for')
      || (p_listing -> 'booking_purposes') || (p_listing -> 'booking_restrictions')
    ) as item(value)
    where jsonb_typeof(item.value) <> 'string'
       or length(item.value #>> '{}') > 120
       or length(trim(item.value #>> '{}')) = 0
  ) then
    raise exception 'Listing detail lists contain invalid values' using errcode = '22023';
  end if;
  if exists (
    select 1
    from jsonb_array_elements_text(p_listing -> 'suitable_for') as item(value)
    where item.value not in ('Venue Bookings', 'Film Shooting Locations')
  ) then
    raise exception 'Listing purpose is not supported' using errcode = '22023';
  end if;

  select * into v_import
  from public.excel_venue_imports
  where batch_id = p_batch_id and venue_id = p_venue_id;
  if not found then
    raise exception 'Property is not part of this Excel batch' using errcode = '42501';
  end if;

  select * into v_old_venue
  from public.venues venue
  where venue.id = p_venue_id and venue.owner_id = v_batch.owner_admin_id
  for update;
  if not found then
    raise exception 'Imported property was not found' using errcode = 'P0002';
  end if;

  update public.venues venue
  set name = p_listing ->> 'name',
      category = p_listing ->> 'category',
      subcategory = array(select jsonb_array_elements_text(p_listing -> 'subcategory')),
      film_category = p_listing ->> 'film_category',
      film_subcategory = array(select jsonb_array_elements_text(p_listing -> 'film_subcategory')),
      city = p_listing ->> 'city',
      state = p_listing ->> 'state',
      area = p_listing ->> 'area',
      pincode = p_listing ->> 'pincode',
      address = p_listing ->> 'address',
      gst_number = p_listing ->> 'gst_number',
      description = p_listing ->> 'description',
      amenities = array(select jsonb_array_elements_text(p_listing -> 'amenities')),
      suitable_for = array(select jsonb_array_elements_text(p_listing -> 'suitable_for')),
      booking_purposes = array(select jsonb_array_elements_text(p_listing -> 'booking_purposes')),
      booking_restrictions = array(select jsonb_array_elements_text(p_listing -> 'booking_restrictions'))
  where venue.id = p_venue_id and venue.owner_id = v_batch.owner_admin_id
  returning venue.* into v_venue;
  if not found then
    raise exception 'Imported property was not found' using errcode = 'P0002';
  end if;

  insert into public.audit_log (
    actor_id, action, entity_type, entity_id, entity_label, from_value, to_value
  ) values (
    auth.uid(), 'excel_verification_listing_updated', 'venue', p_venue_id,
    v_import.property_code || ' · ' || v_import.venue_name,
    jsonb_build_object(
      'name', v_old_venue.name, 'category', v_old_venue.category,
      'subcategory', v_old_venue.subcategory, 'film_category', v_old_venue.film_category,
      'film_subcategory', v_old_venue.film_subcategory, 'city', v_old_venue.city,
      'state', v_old_venue.state, 'area', v_old_venue.area, 'pincode', v_old_venue.pincode,
      'address', v_old_venue.address, 'gst_number', v_old_venue.gst_number,
      'description', v_old_venue.description, 'amenities', v_old_venue.amenities,
      'suitable_for', v_old_venue.suitable_for, 'booking_purposes', v_old_venue.booking_purposes,
      'booking_restrictions', v_old_venue.booking_restrictions
    )::text,
    jsonb_build_object(
      'name', v_venue.name, 'category', v_venue.category,
      'subcategory', v_venue.subcategory, 'film_category', v_venue.film_category,
      'film_subcategory', v_venue.film_subcategory, 'city', v_venue.city,
      'state', v_venue.state, 'area', v_venue.area, 'pincode', v_venue.pincode,
      'address', v_venue.address, 'gst_number', v_venue.gst_number,
      'description', v_venue.description, 'amenities', v_venue.amenities,
      'suitable_for', v_venue.suitable_for, 'booking_purposes', v_venue.booking_purposes,
      'booking_restrictions', v_venue.booking_restrictions
    )::text
  );
  return v_venue;
end;
$$;

revoke all on function public.update_excel_verification_listing(uuid, uuid, jsonb)
  from public, anon;
grant execute on function public.update_excel_verification_listing(uuid, uuid, jsonb)
  to authenticated;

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

drop function if exists public.create_excel_import_venue(uuid, jsonb, text, text, text);

create or replace function public.create_excel_import_venue(
  p_owner_admin_id uuid,
  p_batch_id uuid,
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
  v_batch_id uuid;
begin
  if v_uploader_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if jsonb_typeof(p_venue) is distinct from 'object' then
    raise exception 'Venue payload must be an object' using errcode = '22023';
  end if;
  select batch.id into v_batch_id
  from public.excel_venue_import_batches batch
  where batch.id = p_batch_id
    and batch.owner_admin_id = p_owner_admin_id
    and batch.uploader_id = v_uploader_id
    and batch.status = 'processing'
  for share;
  if not found then
    raise exception 'Excel import batch is not active for this account'
      using errcode = '42501';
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
     or length(coalesce(p_venue ->> 'name', '')) > 120
     or length(trim(coalesce(p_venue ->> 'slug', ''))) not between 1 and 120
     or length(coalesce(p_venue ->> 'category', '')) > 120
     or length(coalesce(p_venue ->> 'city', '')) > 120
     or length(coalesce(p_venue ->> 'state', '')) > 120
     or length(coalesce(p_venue ->> 'address', '')) > 240
     or length(coalesce(p_venue ->> 'area', '')) > 120
     or length(coalesce(p_venue ->> 'pincode', '')) > 6
     or (nullif(trim(p_venue ->> 'pincode'), '') is not null
         and (p_venue ->> 'pincode') !~ '^[1-9][0-9]{5}$')
     or length(coalesce(p_venue ->> 'gst_number', '')) > 20
     or length(coalesce(p_venue ->> 'description', '')) > 600
     or jsonb_typeof(p_venue -> 'suitable_for') is distinct from 'array'
     or jsonb_array_length(p_venue -> 'suitable_for') > 2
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
    batch_id, venue_id, owner_admin_id, uploader_id, uploader_name, uploader_email,
    property_code, venue_name, city, state
  ) values (
    p_batch_id, v_venue.id, v_owner_admin_id, v_uploader_id, v_uploader_name, v_uploader_email,
    v_venue.property_code, v_venue.name, v_venue.city, v_venue.state
  );

  return next v_venue;
end;
$$;

revoke all on function public.create_excel_import_venue(uuid, uuid, jsonb, text, text, text)
  from public, anon;
grant execute on function public.create_excel_import_venue(uuid, uuid, jsonb, text, text, text)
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

create or replace function public.cleanup_expired_incomplete_excel_batches()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted_count integer;
begin
  delete from public.excel_venue_import_batches batch
  where batch.status in ('processing', 'incomplete')
    and coalesce(batch.finalized_at, batch.created_at) < now() - interval '7 days';

  get diagnostics v_deleted_count = row_count;
  return v_deleted_count;
end;
$$;

revoke all on function public.cleanup_expired_incomplete_excel_batches()
  from public, anon, authenticated;

create extension if not exists pg_cron;

select cron.unschedule(jobid)
from cron.job
where jobname = 'cleanup-expired-incomplete-excel-batches';

select cron.schedule(
  'cleanup-expired-incomplete-excel-batches',
  '15 3 * * *',
  'select public.cleanup_expired_incomplete_excel_batches();'
);
