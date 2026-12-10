
-- ============================================================================
-- Source: .\supabase\schema.sql
-- ============================================================================

-- VacciTrack Supabase setup
-- Safe to run repeatedly. Most existing data is retained; cleanup is documented below.

do $$
begin
  create type public.user_role as enum ('staff', 'client', 'viewer');
exception when duplicate_object then null;
end $$;

do $$
begin
  if exists (
    select 1 from pg_enum
    where enumtypid = 'public.user_role'::regtype and enumlabel = 'bhw'
  ) and not exists (
    select 1 from pg_enum
    where enumtypid = 'public.user_role'::regtype and enumlabel = 'staff'
  ) then
    alter type public.user_role rename value 'bhw' to 'staff';
  end if;
end $$;

do $$
begin
  create type public.account_status as enum ('active', 'disabled', 'pending');
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.animal_species as enum ('Dog', 'Cat');
exception when duplicate_object then null;
end $$;

do $$
begin
  create type public.animal_classification as enum ('Pet', 'Stray');
exception when duplicate_object then null;
end $$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role public.user_role not null default 'client',
  username text,
  contact_number text,
  id_document_reference text,
  profile_picture_path text,
  status public.account_status not null default 'active',
  archived_at timestamptz,
  archived_status public.account_status,
  preferred_language text not null default 'en',
  notify_sms boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.profiles add column if not exists username text;
alter table public.profiles add column if not exists contact_number text;
alter table public.profiles add column if not exists id_document_reference text;
alter table public.profiles add column if not exists profile_picture_path text;
alter table public.profiles add column if not exists status public.account_status not null default 'active';
alter table public.profiles add column if not exists archived_at timestamptz;
alter table public.profiles add column if not exists archived_status public.account_status;
alter table public.profiles add column if not exists preferred_language text not null default 'en';
alter table public.profiles add column if not exists notify_sms boolean not null default true;
-- Remove the retired email preference field; its stored values are intentionally discarded.
alter table public.profiles drop column if exists notify_email;
update public.profiles
set preferred_language = coalesce(preferred_language, 'en'),
    notify_sms = coalesce(notify_sms, true)
where preferred_language is null
   or notify_sms is null;
alter table public.profiles alter column preferred_language set default 'en';
alter table public.profiles alter column preferred_language set not null;
alter table public.profiles alter column notify_sms set default true;
alter table public.profiles alter column notify_sms set not null;
create unique index if not exists profiles_username_unique on public.profiles (username) where username is not null;

alter table public.profiles drop constraint if exists profiles_preferred_language_check;
alter table public.profiles add constraint profiles_preferred_language_check
  check (preferred_language in ('en', 'tl', 'hil'));

alter table public.profiles drop constraint if exists profiles_role_check;
update public.profiles set role = 'staff' where role::text in ('admin', 'bhw', 'veterinarian');
alter table public.profiles add constraint profiles_role_check
  check (role::text in ('staff', 'client', 'viewer'));

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'staff');
$$;

create or replace function public.prevent_self_profile_privilege_change()
returns trigger
language plpgsql
as $$
begin
  if auth.uid() = old.id
    and (new.role is distinct from old.role or new.status is distinct from old.status) then
    raise exception 'Profile role and status cannot be changed by the account owner.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_prevent_self_privilege_change on public.profiles;
create trigger profiles_prevent_self_privilege_change
before update of role, status on public.profiles
for each row execute function public.prevent_self_profile_privilege_change();

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_contact_number_format') then
    alter table public.profiles add constraint profiles_contact_number_format
      check (contact_number is null or contact_number ~ '^09[0-9]{9}$');
  end if;
end $$;

create table if not exists public.puroks (
  id bigint generated by default as identity primary key,
  name text not null unique,
  latitude numeric(10, 7) not null,
  longitude numeric(10, 7) not null,
  created_at timestamptz not null default now()
);

create table if not exists public.animals (
  id bigint generated by default as identity primary key,
  name text not null,
  species public.animal_species not null default 'Dog',
  classification public.animal_classification not null default 'Pet',
  neutered boolean not null default false,
  owner_name text not null,
  contact_number text,
  impound_area text,
  user_id uuid references auth.users(id) on delete set null,
  purok_id bigint not null references public.puroks(id),
  breed text,
  age integer not null default 0 check (age >= 0),
  sex text,
  vaccinated boolean not null default false,
  vaccine_date date,
  next_due_date date,
  vaccine_type text,
  latitude numeric(10, 7),
  longitude numeric(10, 7),
  color text,
  notes text,
  image_references text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.animals add column if not exists image_references text[] not null default '{}';

alter table public.animals add column if not exists user_id uuid references auth.users(id) on delete set null;
alter table public.animals add column if not exists contact_number text;
alter table public.animals add column if not exists impound_area text;
alter table public.animals add column if not exists vaccine_type text;
alter table public.animals add column if not exists latitude numeric(10, 7);
alter table public.animals add column if not exists longitude numeric(10, 7);
alter table public.animals add column if not exists color text;
alter table public.animals add column if not exists notes text;
alter table public.animals add column if not exists updated_at timestamptz not null default now();
alter table public.animals add column if not exists pound_status text;
alter table public.animals add column if not exists neutered boolean not null default false;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'animals_pound_status_check') then
    alter table public.animals add constraint animals_pound_status_check
      check (pound_status is null or pound_status in ('Under Observation', 'Up for Adoption', 'Reclaimed'));
  end if;
end $$;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'animals_vaccine_date_required') then
    alter table public.animals add constraint animals_vaccine_date_required
      check (vaccinated = false or vaccine_date is not null);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'animals_next_due_after_vaccine') then
    alter table public.animals add constraint animals_next_due_after_vaccine
      check (next_due_date is null or vaccine_date is null or next_due_date >= vaccine_date);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'animals_contact_number_format') then
    alter table public.animals add constraint animals_contact_number_format
      check (contact_number is null or contact_number ~ '^09[0-9]{9}$');
  end if;
end $$;

create or replace function public.validate_animal_dates()
returns trigger
language plpgsql
as $$
begin
  if new.vaccine_date > current_date then
    raise exception 'Vaccination date cannot be in the future';
  end if;
  if new.next_due_date is not null and new.vaccine_date is not null and new.next_due_date < new.vaccine_date then
    raise exception 'Next due date must be on or after vaccine date';
  end if;
  return new;
end;
$$;

drop trigger if exists animals_validate_dates on public.animals;
create trigger animals_validate_dates
before insert or update on public.animals
for each row execute function public.validate_animal_dates();

-- Mirrors validate_animal_dates() above, but for individual booster/history
-- rows — previously only the animals table's headline vaccine_date was
-- guarded at the DB level, so a booster recorded straight into
-- vaccination_history had no future-date check at all.
create or replace function public.validate_vaccination_history_dates()
returns trigger
language plpgsql
as $$
begin
  if new.vaccine_date > current_date then
    raise exception 'Vaccination date cannot be in the future';
  end if;
  if new.next_due_date is not null and new.next_due_date < new.vaccine_date then
    raise exception 'Next due date must be on or after vaccine date';
  end if;
  return new;
end;
$$;

drop trigger if exists vaccination_history_validate_dates on public.vaccination_history;
create trigger vaccination_history_validate_dates
before insert or update on public.vaccination_history
for each row execute function public.validate_vaccination_history_dates();

create table if not exists public.breeds (
  id bigint generated by default as identity primary key,
  name text not null,
  species public.animal_species not null default 'Dog',
  created_at timestamptz not null default now(),
  unique (name, species)
);

create table if not exists public.vaccines (
  id bigint generated by default as identity primary key,
  name text not null unique,
  species text not null default 'Both',
  created_at timestamptz not null default now()
);

alter table public.vaccines add column if not exists species text not null default 'Both';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'vaccines_species_check') then
    alter table public.vaccines add constraint vaccines_species_check
      check (species in ('Dog', 'Cat', 'Both'));
  end if;
end $$;


create table if not exists public.vaccination_history (
  id bigint generated by default as identity primary key,
  animal_id bigint not null references public.animals(id) on delete cascade,
  vaccine_date date not null,
  next_due_date date,
  vaccine_type text,
  administered_by text,
  notes text,
  recorded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Vaccination visits scheduled by Staff and assigned to another Staff member,
-- distinct from the Planning tab's derived overdue/due-soon lists: a row
-- here is a concrete, tracked task rather than just a status filter.
create table if not exists public.appointments (
  id bigint generated by default as identity primary key,
  animal_id bigint not null references public.animals(id) on delete cascade,
  assigned_to uuid not null references auth.users(id) on delete cascade,
  scheduled_date date not null,
  status text not null default 'Scheduled',
  notes text,
  completion_submitted_at timestamptz,
  completion_submitted_by uuid references auth.users(id) on delete set null,
  owner_confirmed_at timestamptz,
  owner_confirmed_by uuid references auth.users(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.appointments add column if not exists completion_submitted_at timestamptz;
alter table public.appointments add column if not exists completion_submitted_by uuid references auth.users(id) on delete set null;
alter table public.appointments add column if not exists owner_confirmed_at timestamptz;
alter table public.appointments add column if not exists owner_confirmed_by uuid references auth.users(id) on delete set null;

create index if not exists appointments_scheduled_date_idx on public.appointments (scheduled_date);
create index if not exists appointments_assigned_to_idx on public.appointments (assigned_to);

create table if not exists public.feedback (
  id bigint generated by default as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  name text,
  contact text,
  category text not null default 'Suggestion',
  message text not null,
  status text not null default 'New',
  admin_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.audit_log (
  id bigint generated by default as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  action text not null,
  table_name text not null,
  record_id bigint,
  notes text,
  created_at timestamptz not null default now()
);

-- Message content is intentionally not stored; this table keeps delivery metadata only.
create table if not exists public.message_history (
  id bigint generated by default as identity primary key,
  channel text not null check (channel in ('sms', 'email')),
  message_type text not null check (message_type in ('custom', 'test')),
  recipient_name text,
  recipient_address text not null,
  subject text,
  status text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  sent_by text not null,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create index if not exists message_history_created_at_idx
  on public.message_history (created_at desc);

revoke all on table public.message_history from anon, authenticated;
grant all on table public.message_history to service_role;
grant usage, select on sequence public.message_history_id_seq to service_role;

-- System notifications for overdue vaccines and alerts
create table if not exists public.notifications (
  id bigint generated by default as identity primary key,
  user_id uuid references auth.users(id) on delete cascade,
  title text not null,
  message text not null,
  type text not null default 'info',
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.notifications add column if not exists dedupe_key text;
create unique index if not exists notifications_dedupe_key_unique on public.notifications (dedupe_key) where dedupe_key is not null;

create table if not exists public.vaccination_alerts (
  id bigint generated by default as identity primary key,
  animal_id bigint not null references public.animals(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  due_date date not null,
  alert_type text not null default '7_day',
  channel text not null default 'sms',
  reminder_type text not null default 'D7',
  status text not null default 'pending',
  recipient text,
  message text,
  attempts integer not null default 1,
  provider_message_id text,
  error_message text,
  last_attempt_at timestamptz not null default now(),
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  constraint vaccination_alerts_deduplication_key unique (animal_id, due_date, channel, reminder_type),
  check (channel in ('sms', 'email')),
  check (reminder_type in ('D7', 'D1', 'OVERDUE')),
  check (status in ('pending', 'sent', 'failed'))
);

alter table public.vaccination_alerts add column if not exists reminder_type text not null default 'D7';
alter table public.vaccination_alerts add column if not exists recipient text;
alter table public.vaccination_alerts add column if not exists message text;
alter table public.vaccination_alerts add column if not exists attempts integer not null default 1;
alter table public.vaccination_alerts add column if not exists last_attempt_at timestamptz not null default now();

-- Existing sent rows distinguish old overdue sends from upcoming sends by when they were sent.
update public.vaccination_alerts
set reminder_type = 'OVERDUE'
where reminder_type = 'D7'
  and (
    (sent_at is not null and (sent_at at time zone 'Asia/Manila')::date >= due_date)
    or (sent_at is null and due_date < (now() at time zone 'Asia/Manila')::date)
  );

alter table public.vaccination_alerts drop constraint if exists vaccination_alerts_animal_id_due_date_channel_key;
alter table public.vaccination_alerts drop constraint if exists vaccination_alerts_deduplication_key;
alter table public.vaccination_alerts add constraint vaccination_alerts_deduplication_key
  unique (animal_id, due_date, channel, reminder_type);
alter table public.vaccination_alerts drop constraint if exists vaccination_alerts_channel_check;
alter table public.vaccination_alerts add constraint vaccination_alerts_channel_check
  check (channel in ('sms', 'email'));
alter table public.vaccination_alerts drop constraint if exists vaccination_alerts_reminder_type_check;
alter table public.vaccination_alerts add constraint vaccination_alerts_reminder_type_check
  check (reminder_type in ('D7', 'D1', 'OVERDUE'));
alter table public.vaccination_alerts drop constraint if exists vaccination_alerts_status_check;
alter table public.vaccination_alerts add constraint vaccination_alerts_status_check
  check (status in ('pending', 'sent', 'failed'));

create index if not exists vaccination_alerts_due_date_idx on public.vaccination_alerts (due_date, status);
create index if not exists vaccination_alerts_retry_idx on public.vaccination_alerts (status, last_attempt_at);

create or replace function public.enqueue_vaccination_alerts(p_alerts jsonb)
returns integer
language plpgsql
security definer set search_path = pg_catalog
as $$
declare
  inserted_count integer;
begin
  insert into public.vaccination_alerts (
    animal_id, user_id, due_date, channel, reminder_type, status, recipient, message, attempts, last_attempt_at
  )
  select
    queued.animal_id, queued.user_id, queued.due_date, queued.channel, queued.reminder_type,
    'pending', queued.recipient, queued.message, 0, now() - interval '11 minutes'
  from jsonb_to_recordset(p_alerts) as queued(
    animal_id bigint,
    user_id uuid,
    due_date date,
    channel text,
    reminder_type text,
    recipient text,
    message text
  )
  on conflict on constraint vaccination_alerts_deduplication_key do nothing;

  get diagnostics inserted_count = row_count;
  return inserted_count;
end;
$$;

revoke all on function public.enqueue_vaccination_alerts(jsonb) from public, anon, authenticated;
grant execute on function public.enqueue_vaccination_alerts(jsonb) to service_role;

create or replace function public.claim_vaccination_alert(
  p_animal_id bigint,
  p_user_id uuid,
  p_due_date date,
  p_channel text,
  p_reminder_type text,
  p_recipient text,
  p_message text
)
returns bigint
language plpgsql
security definer set search_path = pg_catalog
as $$
declare
  claimed_id bigint;
begin
  insert into public.vaccination_alerts as current_alert (
    animal_id, user_id, due_date, channel, reminder_type, status, recipient, message, attempts, last_attempt_at
  )
  values (
    p_animal_id, p_user_id, p_due_date, p_channel, p_reminder_type, 'pending', p_recipient, p_message, 1, now()
  )
  on conflict on constraint vaccination_alerts_deduplication_key
  do update set
    status = 'pending',
    recipient = excluded.recipient,
    message = excluded.message,
    attempts = current_alert.attempts + 1,
    provider_message_id = null,
    error_message = null,
    last_attempt_at = now()
  where current_alert.status = 'failed'
     or (current_alert.status = 'pending' and current_alert.last_attempt_at < now() - interval '10 minutes')
  returning id into claimed_id;

  return claimed_id;
end;
$$;

revoke all on function public.claim_vaccination_alert(bigint, uuid, date, text, text, text, text) from public, anon, authenticated;
grant execute on function public.claim_vaccination_alert(bigint, uuid, date, text, text, text, text) to service_role;

create table if not exists public.vaccination_appointments (
  id bigint generated by default as identity primary key,
  animal_id bigint not null references public.animals(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  assigned_staff_id uuid references public.profiles(id) on delete set null,
  appointment_at timestamptz not null,
  vaccine_type text,
  location text,
  status text not null default 'Scheduled',
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status in ('Scheduled', 'Confirmed', 'Completed', 'Cancelled', 'Rescheduled'))
);

alter table public.vaccination_appointments add column if not exists assigned_staff_id uuid references public.profiles(id) on delete set null;
alter table public.vaccination_appointments add column if not exists vaccine_type text;
alter table public.vaccination_appointments add column if not exists location text;
alter table public.vaccination_appointments add column if not exists status text not null default 'Scheduled';
alter table public.vaccination_appointments add column if not exists notes text;
alter table public.vaccination_appointments add column if not exists created_by uuid references auth.users(id) on delete set null;
alter table public.vaccination_appointments add column if not exists updated_at timestamptz not null default now();

alter table public.vaccination_appointments drop constraint if exists vaccination_appointments_status_check;
alter table public.vaccination_appointments add constraint vaccination_appointments_status_check
  check (status in ('Scheduled', 'Confirmed', 'Completed', 'Cancelled', 'Rescheduled'));

create index if not exists vaccination_appointments_animal_idx on public.vaccination_appointments (animal_id, appointment_at);
create index if not exists vaccination_appointments_owner_idx on public.vaccination_appointments (owner_id, appointment_at);
create index if not exists vaccination_appointments_staff_idx on public.vaccination_appointments (assigned_staff_id, appointment_at);
create index if not exists vaccination_appointments_status_idx on public.vaccination_appointments (status, appointment_at);

-- Login attempt tracking for brute-force protection
create table if not exists public.login_attempts (
  id bigint generated by default as identity primary key,
  username text not null,
  ip_address text,
  success boolean not null default false,
  created_at timestamptz not null default now()
);

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'login_attempts' and column_name = 'email'
  ) and not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'login_attempts' and column_name = 'username'
  ) then
    alter table public.login_attempts rename column email to username;
  end if;
end $$;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'feedback_category_check') then
    alter table public.feedback add constraint feedback_category_check
      check (category in ('Bug Report', 'Suggestion', 'Complaint', 'Compliment', 'Other'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'feedback_status_check') then
    alter table public.feedback add constraint feedback_status_check
      check (status in ('New', 'Reviewed', 'Resolved'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'notifications_type_check') then
    alter table public.notifications add constraint notifications_type_check
      check (type in ('info', 'warning', 'danger', 'success'));
  end if;
end $$;

alter table public.appointments drop constraint if exists appointments_status_check;
alter table public.appointments add constraint appointments_status_check
  check (status in ('Scheduled', 'Awaiting owner confirmation', 'Completed', 'Cancelled', 'Missed'));

alter table public.audit_log drop constraint if exists audit_action_check;
alter table public.audit_log add constraint audit_action_check
  check (action in ('INSERT', 'UPDATE', 'DELETE', 'SMS_SENT', 'SMS_ATTEMPT', 'EMAIL_SENT', 'EMAIL_ATTEMPT'));

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists animals_set_updated_at on public.animals;
create trigger animals_set_updated_at
before update on public.animals
for each row execute function public.set_updated_at();

drop trigger if exists feedback_set_updated_at on public.feedback;
create trigger feedback_set_updated_at
before update on public.feedback
for each row execute function public.set_updated_at();

drop trigger if exists appointments_set_updated_at on public.appointments;
create trigger appointments_set_updated_at
before update on public.appointments
for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, role, username, contact_number, id_document_reference, status)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(coalesce(new.email, 'VacciTrack user'), '@', 1)),
    'client',
    nullif(new.raw_user_meta_data ->> 'username', ''),
    nullif(new.raw_user_meta_data ->> 'contact_number', ''),
    nullif(new.raw_user_meta_data ->> 'id_document_reference', ''),
    'pending'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- Auto-generate notifications when an animal becomes overdue
create or replace function public.notify_overdue_vaccines()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_animal_id bigint;
  v_owner uuid;
  v_name text;
  v_due date;
begin
  for v_animal_id, v_owner, v_name, v_due in
    select id, user_id, name, next_due_date
    from public.animals
    where next_due_date is not null
      and next_due_date < current_date
      and user_id is not null
  loop
    insert into public.notifications (user_id, title, message, type, dedupe_key)
    values (
      v_owner,
      'Expired vaccination',
      format('%s''s vaccination expired on %s. Please schedule a follow-up.', v_name, to_char(v_due, 'Mon DD, YYYY')),
      'danger',
      format('overdue:%s:%s:%s', v_owner, v_animal_id, v_due)
    )
    on conflict do nothing;
  end loop;
  return new;
end;
$$;

drop trigger if exists animals_notify_overdue on public.animals;
create trigger animals_notify_overdue
after insert or update on public.animals
for each row execute function public.notify_overdue_vaccines();

-- Notify an account owner when a vaccination schedule is first recorded or changed.
create or replace function public.notify_vaccination_schedule()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_schedule_changed boolean := false;
begin
  if tg_op = 'INSERT' then
    v_schedule_changed := true;
  else
    v_schedule_changed := old.next_due_date is distinct from new.next_due_date
      or old.vaccinated is distinct from new.vaccinated;
  end if;

  if new.user_id is not null
    and new.vaccinated
    and new.next_due_date is not null
    and v_schedule_changed then
    insert into public.notifications (user_id, title, message, type, dedupe_key)
    values (
      new.user_id,
      'Vaccination schedule set',
      format('%s''s next vaccination is scheduled for %s.', new.name, to_char(new.next_due_date, 'Mon DD, YYYY')),
      'info',
      format('vaccination-schedule:%s:%s', new.id, new.next_due_date)
    )
    on conflict do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists animals_notify_vaccination_schedule on public.animals;
create trigger animals_notify_vaccination_schedule
after insert or update of next_due_date, vaccinated on public.animals
for each row execute function public.notify_vaccination_schedule();

alter table public.profiles enable row level security;
alter table public.puroks enable row level security;
alter table public.animals enable row level security;
alter table public.breeds enable row level security;
alter table public.vaccines enable row level security;
alter table public.vaccination_history enable row level security;
alter table public.appointments enable row level security;
alter table public.feedback enable row level security;
alter table public.audit_log enable row level security;
alter table public.message_history enable row level security;
alter table public.notifications enable row level security;
alter table public.vaccination_alerts enable row level security;
alter table public.vaccination_appointments enable row level security;
alter table public.login_attempts enable row level security;

-- Lets the dashboard subscribe to live inserts/updates/deletes on animals
-- (src/app/page.tsx) instead of only seeing changes after a reload. RLS
-- above still governs who actually receives which rows over that channel.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'animals'
  ) then
    alter publication supabase_realtime add table public.animals;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'puroks'
  ) then
    alter publication supabase_realtime add table public.puroks;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications'
  ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

drop policy if exists "Users can read their own profile" on public.profiles;
create policy "Users can read their own profile"
  on public.profiles for select to authenticated using (id = auth.uid());

drop policy if exists "Users can update their own profile" on public.profiles;
revoke update on public.profiles from authenticated;

drop policy if exists "Admins can manage profiles" on public.profiles;
drop policy if exists "Staff can manage profiles" on public.profiles;
drop policy if exists "Staff can read profiles" on public.profiles;
create policy "Staff can read profiles"
  on public.profiles for select to authenticated
  using (public.is_staff());

drop policy if exists "Authenticated users can read puroks" on public.puroks;
create policy "Authenticated users can read puroks"
  on public.puroks for select to authenticated using (true);

drop policy if exists "Staff can manage puroks" on public.puroks;
drop policy if exists "Admins can manage puroks" on public.puroks;

drop policy if exists "Staff can read animals" on public.animals;
create policy "Staff can read animals"
  on public.animals for select to authenticated
  using (exists (select 1 from public.profiles where id = auth.uid() and role = 'staff'));

drop policy if exists "Clients can read own animals" on public.animals;
create policy "Clients can read own animals"
  on public.animals for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "Staff can add animals" on public.animals;
create policy "Staff can add animals"
  on public.animals for insert to authenticated
  with check (exists (select 1 from public.profiles where id = auth.uid() and role = 'staff'));

drop policy if exists "Clients can add own animals" on public.animals;
create policy "Clients can add own animals"
  on public.animals for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "Staff can update animals" on public.animals;
create policy "Staff can update animals"
  on public.animals for update to authenticated
  using (exists (select 1 from public.profiles where id = auth.uid() and role = 'staff'));

drop policy if exists "Clients can update own animals" on public.animals;
drop policy if exists "Clients can update animals" on public.animals;
create policy "Clients can update own animals"
  on public.animals for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "Authenticated users can read breeds" on public.breeds;
create policy "Authenticated users can read breeds"
  on public.breeds for select to authenticated using (true);

drop policy if exists "Staff can manage breeds" on public.breeds;
create policy "Staff can manage breeds"
  on public.breeds for all to authenticated
  using (exists (select 1 from public.profiles where id = auth.uid() and role = 'staff'))
  with check (exists (select 1 from public.profiles where id = auth.uid() and role = 'staff'));

drop policy if exists "Authenticated users can read vaccines" on public.vaccines;
create policy "Authenticated users can read vaccines"
  on public.vaccines for select to authenticated using (true);

drop policy if exists "Staff can manage vaccines" on public.vaccines;
drop policy if exists "Admins can manage vaccines" on public.vaccines;

drop policy if exists "Staff can manage vaccination history" on public.vaccination_history;
create policy "Staff can manage vaccination history"
  on public.vaccination_history for all to authenticated
  using (exists (select 1 from public.profiles where id = auth.uid() and role = 'staff'))
  with check (exists (select 1 from public.profiles where id = auth.uid() and role = 'staff'));

drop policy if exists "Users can read own animal vaccination history" on public.vaccination_history;
create policy "Users can read own animal vaccination history"
  on public.vaccination_history for select to authenticated
  using (exists (
    select 1 from public.animals
    where animals.id = vaccination_history.animal_id
      and animals.user_id = auth.uid()
  ));

drop policy if exists "Staff can manage appointments" on public.appointments;
drop policy if exists "Admins can manage appointments" on public.appointments;
drop policy if exists "Staff can read appointments" on public.appointments;
drop policy if exists "Assigned BHW can view appointments" on public.appointments;
drop policy if exists "Assigned Staff can read appointments" on public.appointments;
create policy "Assigned Staff can read appointments"
  on public.appointments for select to authenticated
  using (
    assigned_to = auth.uid()
    and exists (select 1 from public.profiles where id = auth.uid() and role = 'staff')
  );

drop policy if exists "Users can read own animal appointments" on public.appointments;
create policy "Users can read own animal appointments"
  on public.appointments for select to authenticated
  using (exists (
    select 1 from public.animals
    where animals.id = appointments.animal_id
      and animals.user_id = auth.uid()
  ) and exists (
    select 1 from public.profiles where id = auth.uid() and role = 'client'
  ));

-- Clients submit feedback, Staff can read it, and LGU manages its status.
drop policy if exists "Users can submit feedback" on public.feedback;
drop policy if exists "Clients can submit feedback" on public.feedback;
create policy "Clients can submit feedback"
  on public.feedback for insert to authenticated with check (
    user_id = auth.uid()
    and exists (select 1 from public.profiles where id = auth.uid() and role = 'client')
  );

-- Clients can only send feedback, not read it back; receiving feedback is staff-only.
drop policy if exists "Users can read own feedback" on public.feedback;

drop policy if exists "Staff can read feedback" on public.feedback;
create policy "Staff can read feedback"
  on public.feedback for select to authenticated
  using (exists (select 1 from public.profiles where id = auth.uid() and role = 'staff'));

drop policy if exists "Admins can manage feedback" on public.feedback;
drop policy if exists "Staff can manage feedback" on public.feedback;

-- Audit-log reads are restricted to the separate LGU portal, which uses the
-- service role. No authenticated profile role can read these rows directly.
drop policy if exists "Admins can read audit log" on public.audit_log;
drop policy if exists "Staff can read audit log" on public.audit_log;

-- Lets a client self-log their own animal registration (src/app/page.tsx
-- registerAnimal, which inserts via the RLS-respecting browser client
-- rather than a server action). Scoped tight: only their own user_id, only
-- an INSERT on animals — they cannot write any other audit entry.
drop policy if exists "Users can log their own animal registration" on public.audit_log;
create policy "Users can log their own animal registration"
  on public.audit_log for insert to authenticated
  with check (user_id = auth.uid() and action = 'INSERT' and table_name = 'animals');

drop policy if exists "Users can read own notifications" on public.notifications;
create policy "Users can read own notifications"
  on public.notifications for select to authenticated using (user_id = auth.uid());

drop policy if exists "Users can update own notifications" on public.notifications;
create policy "Users can update own notifications"
  on public.notifications for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "Users can insert own notifications" on public.notifications;
create policy "Users can insert own notifications"
  on public.notifications for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "Staff can manage vaccination appointments" on public.vaccination_appointments;
drop policy if exists "Admins can manage vaccination appointments" on public.vaccination_appointments;
drop policy if exists "Staff can read vaccination appointments" on public.vaccination_appointments;
create policy "Staff can read vaccination appointments"
  on public.vaccination_appointments for select to authenticated
  using (exists (select 1 from public.profiles where id = auth.uid() and role = 'staff'));

drop policy if exists "Clients can read own vaccination appointments" on public.vaccination_appointments;
create policy "Clients can read own vaccination appointments"
  on public.vaccination_appointments for select to authenticated
  using (owner_id = auth.uid());

drop policy if exists "Assigned staff can read vaccination appointments" on public.vaccination_appointments;
create policy "Assigned staff can read vaccination appointments"
  on public.vaccination_appointments for select to authenticated
  using (assigned_staff_id = auth.uid());

drop policy if exists "Admins can read login attempts" on public.login_attempts;
drop policy if exists "Staff can read login attempts" on public.login_attempts;

-- Staff invite links — LGU generates a role-locked, single-use, expiring
-- registration link instead of anyone being able to self-select a staff role.
create table if not exists public.staff_invites (
  id bigint generated by default as identity primary key,
  token text not null unique,
  role public.user_role not null check (role = 'staff'),
  expires_at timestamptz not null default (now() + interval '7 days'),
  used_at timestamptz,
  used_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists staff_invites_token_idx on public.staff_invites (token);

-- Convert old Admin/BHW invites into the unified Staff role.
alter table public.staff_invites drop constraint if exists staff_invites_role_check;
-- Veterinarian invitations are retired and cannot be converted into Staff invitations.
delete from public.staff_invites where role::text = 'veterinarian';
update public.staff_invites set role = 'staff' where role::text in ('admin', 'bhw');
do $$
begin
  alter table public.staff_invites drop constraint if exists staff_invites_role_check;
  alter table public.staff_invites add constraint staff_invites_role_check check (role = 'staff');
end $$;

alter table public.staff_invites add column if not exists claim_id uuid;

-- Atomic claim/finalize/release so two concurrent registrations against the
-- same invite link can never both pass validation and create two staff
-- accounts (a check-then-update read/write race). The claiming UPDATE's
-- WHERE clause is the single point of truth for "is this invite usable" —
-- at most one concurrent caller can ever affect a row and get a claim back.
create or replace function public.claim_staff_invite(p_token text)
returns table (invite_id bigint, invite_role public.user_role, claim_id uuid)
language plpgsql
security definer set search_path = public
as $$
declare
  v_claim_id uuid := gen_random_uuid();
begin
  return query
    update public.staff_invites s
    set used_at = now(), claim_id = v_claim_id
    where s.token = p_token
      and s.used_at is null
      and s.expires_at > now()
    returning s.id, s.role, v_claim_id;
end;
$$;

create or replace function public.finalize_staff_invite(p_invite_id bigint, p_claim_id uuid, p_user_id uuid)
returns boolean
language plpgsql
security definer set search_path = public
as $$
begin
  update public.staff_invites
  set used_by = p_user_id
  where id = p_invite_id and claim_id = p_claim_id;
  return found;
end;
$$;

-- Releases a claim back to "unused" only if the caller still owns it, so a
-- stale/duplicate release can never clobber a different, later claim.
create or replace function public.release_staff_invite(p_invite_id bigint, p_claim_id uuid)
returns boolean
language plpgsql
security definer set search_path = public
as $$
begin
  update public.staff_invites
  set used_at = null, claim_id = null
  where id = p_invite_id and claim_id = p_claim_id;
  return found;
end;
$$;

revoke all on function public.claim_staff_invite(text) from public, anon, authenticated;
revoke all on function public.finalize_staff_invite(bigint, uuid, uuid) from public, anon, authenticated;
revoke all on function public.release_staff_invite(bigint, uuid) from public, anon, authenticated;

alter table public.staff_invites enable row level security;
-- No client policies: only the service-role key (LGU portal, invite registration action) touches this table.

-- One-time SMS codes for account verification and account changes
create table if not exists public.account_otps (
  id bigint generated by default as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  purpose text not null check (purpose in ('account_verification', 'username_change', 'password_change')),
  channel text not null check (channel = 'sms'),
  code_hash text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  attempts integer not null default 0 check (attempts between 0 and 5),
  created_at timestamptz not null default now()
);

alter table public.account_otps add column if not exists attempts integer not null default 0;
alter table public.account_otps drop constraint if exists account_otps_purpose_check;
alter table public.account_otps add constraint account_otps_purpose_check
  check (purpose in ('account_verification', 'username_change', 'password_change'));
alter table public.account_otps drop constraint if exists account_otps_attempts_check;
alter table public.account_otps add constraint account_otps_attempts_check check (attempts between 0 and 5);
-- Only SMS codes are supported; discard any legacy codes delivered through another channel.
delete from public.account_otps where channel <> 'sms';
alter table public.account_otps drop constraint if exists account_otps_channel_check;
alter table public.account_otps add constraint account_otps_channel_check check (channel = 'sms');

create index if not exists account_otps_user_idx on public.account_otps (user_id, purpose, consumed_at);

alter table public.account_otps enable row level security;
-- No client policies: this table is only ever touched by server actions using the service-role key.

create or replace function public.verify_registration_otp(
  p_username text,
  p_contact text,
  p_code_hash text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  target_user_id uuid;
  target_otp_id bigint;
  stored_code_hash text;
  otp_expires_at timestamptz;
  otp_attempts integer;
begin
  select id into target_user_id
  from public.profiles
  where username = p_username
    and contact_number = p_contact
    and role = 'client'
    and status = 'pending'
  for update;

  if not found then
    return false;
  end if;

  select id, code_hash, expires_at, attempts
  into target_otp_id, stored_code_hash, otp_expires_at, otp_attempts
  from public.account_otps
  where user_id = target_user_id
    and purpose = 'account_verification'
    and channel = 'sms'
    and consumed_at is null
  order by created_at desc
  limit 1
  for update;

  if not found or otp_expires_at <= now() or otp_attempts >= 5 then
    return false;
  end if;

  if stored_code_hash <> p_code_hash then
    update public.account_otps
    set attempts = attempts + 1
    where id = target_otp_id;
    return false;
  end if;

  update public.account_otps
  set consumed_at = now()
  where id = target_otp_id;

  update public.profiles
  set status = 'active'
  where id = target_user_id
    and status = 'pending';

  return found;
end;
$$;

revoke all on function public.verify_registration_otp(text, text, text) from public, anon, authenticated;
grant execute on function public.verify_registration_otp(text, text, text) to service_role;

-- Private bucket for registration ID photos
insert into storage.buckets (id, name, public)
values ('id-documents', 'id-documents', false)
on conflict (id) do nothing;

-- Private animal photos submitted for verification.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('animal-images', 'animal-images', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('profile-images', 'profile-images', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "Eligible users can upload their own profile picture" on storage.objects;
create policy "Eligible users can upload their own profile picture"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'profile-images'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (
      select 1 from public.profiles
      where id = auth.uid() and status = 'active' and role::text in ('client', 'staff')
    )
  );

drop policy if exists "Eligible users can read their own profile picture" on storage.objects;
create policy "Eligible users can read their own profile picture"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'profile-images'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (
      select 1 from public.profiles
      where id = auth.uid() and status = 'active' and role::text in ('client', 'staff')
    )
  );

drop policy if exists "Eligible users can remove their own profile picture" on storage.objects;
create policy "Eligible users can remove their own profile picture"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'profile-images'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (
      select 1 from public.profiles
      where id = auth.uid() and status = 'active' and role::text in ('client', 'staff')
    )
  );

drop policy if exists "Users can upload their own animal images" on storage.objects;
create policy "Users can upload their own animal images"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'animal-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Users can read their own animal images" on storage.objects;
create policy "Users can read their own animal images"
  on storage.objects for select to authenticated
  using (bucket_id = 'animal-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Staff can read animal images" on storage.objects;
create policy "Staff can read animal images"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'animal-images'
    and exists (select 1 from public.profiles where id = auth.uid() and role = 'staff')
  );

drop policy if exists "Users can remove their own animal images" on storage.objects;
create policy "Users can remove their own animal images"
  on storage.objects for delete to authenticated
  using (bucket_id = 'animal-images' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Users can upload their own ID document" on storage.objects;
create policy "Users can upload their own ID document"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'id-documents' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Users can read their own ID document" on storage.objects;
create policy "Users can read their own ID document"
  on storage.objects for select to authenticated
  using (bucket_id = 'id-documents' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Admins can read all ID documents" on storage.objects;
drop policy if exists "Staff can read all ID documents" on storage.objects;
create policy "Staff can read all ID documents"
  on storage.objects for select to authenticated
  using (bucket_id = 'id-documents' and public.is_staff());

-- The original 6 puroks seeded here were placeholder/fictional names, now
-- replaced below by the real 55 puroks/subdivisions of Barangay Estefania.
-- Only remove the old fictional rows if no animal record actually points at
-- one (on a fresh/demo database this always deletes cleanly; on a database
-- with real registrations under one of these names, it leaves that row in
-- place rather than orphaning an animal's purok_id).
delete from public.puroks p
where p.name in ('The Palisades', 'Bagong Silang North', 'Celine Homes East', 'Bagong Silang South', 'Zamora Street', 'Celine Homes West')
  and not exists (select 1 from public.animals a where a.purok_id = p.id);

-- Real puroks/subdivisions per Barangay Estefania's socio-economic profile
-- (bacolodcity.gov.ph). See the comment above purokOptions in
-- src/lib/map-data.ts for which of these have real (OSM-geocoded) vs.
-- approximate coordinates.
insert into public.puroks (name, latitude, longitude) values
  ('Arao', 10.6520648, 123.0094026),
  ('Arabay 1', 10.6806643, 123.0022400),
  ('Arabay 2', 10.6852576, 122.9932259),
  ('Bagong Silang', 10.6680692, 122.9871930),
  ('Bethany Court', 10.6657653, 122.9864336),
  ('Buena Royale', 10.6727350, 122.9989359),
  ('Camelot Residences', 10.6876875, 123.0036245),
  ('Camelot Village', 10.6781684, 122.9889292),
  ('Camingawan Proper', 10.6789922, 122.9887868),
  ('Capitol Hills Subdivision', 10.6751569, 123.0068978),
  ('Celine Homes Subdivision', 10.6911506, 122.9954211),
  ('City Ville Subdivision', 10.6705402, 122.9929819),
  ('Country Homes Subdivision Phase 1', 10.6845432, 122.9921925),
  ('Country Homes Subdivision Phase 2', 10.6845432, 122.9921925),
  ('Country Homes Subdivision Phase 3', 10.6845432, 122.9921925),
  ('East Homes 1', 10.6706102, 122.9922890),
  ('East Homes 2', 10.6675672, 122.9931639),
  ('East Homes 3', 10.6764095, 122.9882074),
  ('Elsa', 10.6769938, 123.0064540),
  ('Escuerdo', 10.6847532, 123.0094363),
  ('Estefania Proper', 10.6853956, 122.9867781),
  ('Flora', 10.6690216, 123.0036883),
  ('Fortune Towne - B', 10.6933418, 123.0022165),
  ('Fortune Towne Subdivision', 10.6737953, 122.9863870),
  ('Goldah', 10.6776377, 123.0120068),
  ('Glenwood Residences', 10.6925071, 122.9899141),
  ('Greensville 1 Subdivision', 10.6659430, 122.9963323),
  ('Greensville 4 Subdivision', 10.6904599, 123.0098627),
  ('Jesusa Heights Subdivision', 10.6619853, 122.9947464),
  ('Kaburihan', 10.6852292, 123.0038890),
  ('Kasoy', 10.6813066, 122.9827086),
  ('Lopues Village', 10.6694633, 123.0094958),
  ('La Herencia', 10.6939795, 122.9935184),
  ('Luisville Subdivision', 10.6968519, 122.9975010),
  ('Mayang', 10.6679790, 122.9879886),
  ('Meadows of Camelot', 10.6789469, 122.9930170),
  ('Pag-asa', 10.6829087, 123.0140971),
  ('Paho 1', 10.6621345, 122.9819957),
  ('Paho 2', 10.6616682, 122.9828708),
  ('Paraiso', 10.6904496, 122.9851063),
  ('Pedring', 10.6636609, 123.0017517),
  ('Pequiño', 10.6960365, 123.0061949),
  ('Providence Negros', 10.6672511, 123.0067676),
  ('Sagrado 2', 10.6753717, 122.9867107),
  ('Sambag', 10.6751935, 122.9829969),
  ('Sunshine Valley Subdivision', 10.6729984, 123.0127646),
  ('The Palisades', 10.6691421, 122.9829517),
  ('Villa Alexandra 1', 10.6745713, 122.9921614),
  ('Villa Alexandra 2', 10.6745713, 122.9921614),
  ('Villa Angeles', 10.6977755, 122.9920631),
  ('Villa Estefania', 10.6613296, 122.9850710),
  ('Villa Felicidad', 10.6577841, 122.9826935),
  ('Villa Soledad', 10.6629586, 122.9928247),
  ('Villa Villeta', 10.6627992, 122.9903441),
  ('Villamar', 10.6818868, 122.9858753)
on conflict (name) do nothing;

insert into public.breeds (name, species) values
  ('Aspin', 'Dog'), ('Labrador', 'Dog'), ('Shih Tzu', 'Dog'), ('Pomeranian', 'Dog'),
  ('Persian', 'Cat'), ('Siamese', 'Cat'), ('Puspin', 'Cat'), ('Maine Coon', 'Cat')
on conflict (name, species) do nothing;

insert into public.vaccines (name, species) values
  ('Rabisin (Anti-Rabies)', 'Both'), ('Nobivac DHPPi (Dog Core 5-in-1)', 'Dog'),
  ('Purevax RCP (Cat Core Booster)', 'Cat'), ('Nobivac Rabies', 'Both'), ('Vanguard Plus 5/L (Dog Core)', 'Dog')
on conflict (name) do nothing;

-- Catches rows from a database seeded by an older version of this file,
-- before the species column existed (insert ... on conflict do nothing
-- above won't touch an already-existing row).
update public.vaccines set species = 'Dog' where name in ('Nobivac DHPPi (Dog Core 5-in-1)', 'Vanguard Plus 5/L (Dog Core)') and species = 'Both';
update public.vaccines set species = 'Cat' where name in ('Purevax RCP (Cat Core Booster)') and species = 'Both';


-- ============================================================================
-- Source: .\supabase\migrations\20261124_admin_only_purok_crud.sql
-- ============================================================================

-- Restrict direct database writes to purok lookup records to LGU.
-- The separate LGU portal writes with the service-role client.
drop policy if exists "Staff can manage puroks" on public.puroks;
drop policy if exists "Admins can manage puroks" on public.puroks;

-- Publish purok changes so open workspaces can refresh their risk/report areas.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'puroks'
    ) then
    alter publication supabase_realtime add table public.puroks;
  end if;
end $$;


-- ============================================================================
-- Source: .\supabase\migrations\20261126_admin_only_appointment_scheduling.sql
-- ============================================================================

-- Staff can read their assigned appointments; only the separate LGU portal can manage them.
drop policy if exists "Staff can manage appointments" on public.appointments;
drop policy if exists "Admins can manage appointments" on public.appointments;
drop policy if exists "Staff can read appointments" on public.appointments;
drop policy if exists "Assigned BHW can view appointments" on public.appointments;
drop policy if exists "Assigned Staff can read appointments" on public.appointments;
create policy "Assigned Staff can read appointments"
  on public.appointments for select to authenticated
  using (exists (
    select 1 from public.profiles where id = auth.uid() and role = 'staff'
  ) and assigned_to = auth.uid());


-- ============================================================================
-- Source: .\supabase\migrations\20261126_fix_in_app_notifications.sql
-- ============================================================================

-- Deliver in-app notification changes to open workspaces immediately.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'notifications'
    ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

-- Keep database-generated notifications consistent with the current status name.
create or replace function public.notify_overdue_vaccines()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_owner uuid;
  v_name text;
  v_due date;
begin
  for v_owner, v_name, v_due in
    select user_id, name, next_due_date
    from public.animals
    where next_due_date is not null
      and next_due_date < current_date
      and user_id is not null
  loop
    insert into public.notifications (user_id, title, message, type, dedupe_key)
    values (
      v_owner,
      'Expired vaccination',
      format('%s''s vaccination expired on %s. Please schedule a follow-up.', v_name, to_char(v_due, 'Mon DD, YYYY')),
      'danger',
      format('overdue:%s:%s', v_owner, v_due)
    )
    on conflict do nothing;
  end loop;
  return new;
end;
$$;

-- Update unread legacy notices so the panel uses the current wording right away.
update public.notifications
set title = 'Expired vaccination',
    message = replace(message, 'vaccination was due on', 'vaccination expired on')
where title = 'Vaccination overdue'
  and is_read = false;


-- ============================================================================
-- Source: .\supabase\migrations\20261126_role_notifications_and_planning.sql
-- ============================================================================

-- Include each animal in expired-notice deduplication so one pet's alert does
-- not hide another pet's alert when both share an owner and due date.
create or replace function public.notify_overdue_vaccines()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_animal_id bigint;
  v_owner uuid;
  v_name text;
  v_due date;
begin
  for v_animal_id, v_owner, v_name, v_due in
    select id, user_id, name, next_due_date
    from public.animals
    where next_due_date is not null
      and next_due_date < current_date
      and user_id is not null
  loop
    insert into public.notifications (user_id, title, message, type, dedupe_key)
    values (
      v_owner,
      'Expired vaccination',
      format('%s''s vaccination expired on %s. Please schedule a follow-up.', v_name, to_char(v_due, 'Mon DD, YYYY')),
      'danger',
      format('overdue:%s:%s:%s', v_owner, v_animal_id, v_due)
    )
    on conflict do nothing;
  end loop;
  return new;
end;
$$;

-- Notify clients when a due date is first added or changed on an animal.
create or replace function public.notify_vaccination_schedule()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_schedule_changed boolean := false;
begin
  if tg_op = 'INSERT' then
    v_schedule_changed := true;
  else
    v_schedule_changed := old.next_due_date is distinct from new.next_due_date
      or old.vaccinated is distinct from new.vaccinated;
  end if;

  if new.user_id is not null
    and new.vaccinated
    and new.next_due_date is not null
    and v_schedule_changed then
    insert into public.notifications (user_id, title, message, type, dedupe_key)
    values (
      new.user_id,
      'Vaccination schedule set',
      format('%s''s next vaccination is scheduled for %s.', new.name, to_char(new.next_due_date, 'Mon DD, YYYY')),
      'info',
      format('vaccination-schedule:%s:%s', new.id, new.next_due_date)
    )
    on conflict do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists animals_notify_vaccination_schedule on public.animals;
create trigger animals_notify_vaccination_schedule
after insert or update of next_due_date, vaccinated on public.animals
for each row execute function public.notify_vaccination_schedule();

drop function if exists public.is_admin();

-- Source: .\supabase\migrations\20261204_assigned_staff_appointments_only.sql
-- ============================================================================

drop policy if exists "Staff can read appointments" on public.appointments;
drop policy if exists "Assigned BHW can view appointments" on public.appointments;
drop policy if exists "Assigned Staff can read appointments" on public.appointments;
create policy "Assigned Staff can read appointments"
  on public.appointments for select to authenticated
  using (
    assigned_to = auth.uid()
    and exists (select 1 from public.profiles where id = auth.uid() and role = 'staff')
  );
drop policy if exists "Users can read own animal appointments" on public.appointments;
create policy "Users can read own animal appointments"
  on public.appointments for select to authenticated
  using (
    exists (
      select 1 from public.animals
      where animals.id = appointments.animal_id
        and animals.user_id = auth.uid()
    )
    and exists (select 1 from public.profiles where id = auth.uid() and role = 'client')
  );
