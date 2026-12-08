-- tech-it creator marketplace and shared projects.
-- Least privilege: RLS on every table, column grants so secrets (pattern file paths, Stripe account ids) are never
-- readable from the browser, and purchases are written only by the server (service role) from the Stripe webhook.

create extension if not exists pgcrypto with schema extensions;

-- =====================================================================================================================
-- profiles: one row per auth user, created by a trigger on signup
-- =====================================================================================================================
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 60),
  stripe_account_id text unique,
  stripe_onboarded boolean not null default false,
  created_at timestamptz not null default now()
);

-- =====================================================================================================================
-- patterns: what creators sell
-- =====================================================================================================================
create table public.patterns (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  title text not null check (char_length(title) between 1 and 80),
  description text not null default '' check (char_length(description) <= 1000),
  category text not null check (category in ('shirts', 'pants', 'jackets', 'hats')),
  price_cents integer not null check (price_cents between 300 and 500),
  currency text not null default 'usd' check (currency = 'usd'),
  preview_path text check (preview_path is null or char_length(preview_path) <= 200),
  file_path text not null check (char_length(file_path) <= 200),
  style_id text check (style_id is null or char_length(style_id) <= 60),
  published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  search tsvector generated always as (
    setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(category, '')), 'B') ||
    setweight(to_tsvector('simple', coalesce(description, '')), 'C')
  ) stored
);
create index patterns_search_idx on public.patterns using gin (search);
create index patterns_category_idx on public.patterns (category, created_at desc) where published;
create index patterns_creator_idx on public.patterns (creator_id);

-- =====================================================================================================================
-- purchases: written only by the Stripe webhook with the service role
-- =====================================================================================================================
create table public.purchases (
  id uuid primary key default gen_random_uuid(),
  pattern_id uuid not null references public.patterns (id) on delete restrict,
  buyer_id uuid not null references public.profiles (id) on delete restrict,
  stripe_checkout_session_id text not null unique,
  stripe_payment_intent_id text,
  amount_cents integer not null check (amount_cents >= 0),
  application_fee_cents integer not null check (application_fee_cents >= 0),
  currency text not null default 'usd',
  status text not null check (status in ('pending', 'paid', 'failed', 'refunded')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- one paid purchase per buyer and pattern
create unique index purchases_one_paid_idx on public.purchases (pattern_id, buyer_id) where status = 'paid';
create index purchases_buyer_idx on public.purchases (buyer_id);

-- =====================================================================================================================
-- shared projects
-- =====================================================================================================================
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name text not null default 'Untitled' check (char_length(name) <= 120),
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) <= 5 * 1024 * 1024),
  schema integer not null default 1,
  updated_at timestamptz not null default now(),
  locked_by uuid references public.profiles (id) on delete set null,
  locked_at timestamptz,
  created_at timestamptz not null default now()
);
create index projects_owner_idx on public.projects (owner_id);

create table public.project_members (
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null check (role in ('owner', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);
create index project_members_user_idx on public.project_members (user_id);

-- invites for people who do not have an account yet; turned into members when they sign up.
-- Inviting never says whether an email has an account, so it cannot be used to find out who uses the app.
create table public.project_invites (
  project_id uuid not null references public.projects (id) on delete cascade,
  email text not null check (email = lower(email) and char_length(email) <= 254),
  role text not null check (role in ('editor', 'viewer')),
  invited_by uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (project_id, email)
);

-- =====================================================================================================================
-- helpers (SECURITY DEFINER, fixed search_path, so policies do not recurse through RLS)
-- =====================================================================================================================
create or replace function public.project_role(p_project uuid)
returns text language sql stable security definer set search_path = '' as $$
  select m.role from public.project_members m where m.project_id = p_project and m.user_id = auth.uid();
$$;

create or replace function public.shares_project_with(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.project_members a join public.project_members b on a.project_id = b.project_id
    where a.user_id = auth.uid() and b.user_id = p_user
  );
$$;

create or replace function public.is_public_creator(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.patterns p where p.creator_id = p_user and p.published);
$$;

create or replace function public.is_onboarded(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select stripe_onboarded from public.profiles where id = p_user), false);
$$;

-- a stored pattern file that someone has paid for must not be deleted (buyers keep their download)
create or replace function public.pattern_file_has_buyers(p_path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.patterns p join public.purchases u on u.pattern_id = p.id
    where p.file_path = p_path and u.status = 'paid'
  );
$$;

-- =====================================================================================================================
-- triggers
-- =====================================================================================================================
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, left(coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), split_part(coalesce(new.email, ''), '@', 1)), 60))
  on conflict (id) do nothing;
  -- pending project invites for this email become memberships
  if new.email is not null then
    insert into public.project_members (project_id, user_id, role)
    select i.project_id, new.id, i.role from public.project_invites i where i.email = lower(new.email)
    on conflict do nothing;
    delete from public.project_invites where email = lower(new.email);
  end if;
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
create trigger patterns_touch before update on public.patterns for each row execute function public.touch_updated_at();
create trigger purchases_touch before update on public.purchases for each row execute function public.touch_updated_at();

-- the owner becomes a member with the owner role
create or replace function public.add_owner_member()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.project_members (project_id, user_id, role) values (new.id, new.owner_id, 'owner')
  on conflict (project_id, user_id) do update set role = 'owner';
  return new;
end;
$$;
create trigger projects_owner_member after insert on public.projects for each row execute function public.add_owner_member();

-- Saving a project needs the edit lock. The update policy already checks it; this trigger is the second layer and
-- gives a clear error instead of "0 rows updated". The lock RPCs only change locked_by and locked_at, so they pass.
create or replace function public.enforce_project_lock()
returns trigger language plpgsql set search_path = '' as $$
begin
  if auth.uid() is null then -- service role or SQL console
    new.updated_at := now();
    return new;
  end if;
  if new.owner_id is distinct from old.owner_id then
    raise exception 'project owner cannot be changed' using errcode = '42501';
  end if;
  if (new.data is distinct from old.data or new.name is distinct from old.name or new.schema is distinct from old.schema) then
    if not (old.locked_by = auth.uid() and old.locked_at > now() - interval '2 minutes') then
      raise exception 'project_locked' using errcode = '42501', hint = 'Open the project for editing first.';
    end if;
    new.updated_at := now();
  end if;
  return new;
end;
$$;
create trigger projects_enforce_lock before update on public.projects for each row execute function public.enforce_project_lock();

-- =====================================================================================================================
-- lock RPCs
-- =====================================================================================================================
-- Take or renew the edit lock. Succeeds when the project is unlocked, already locked by the caller, or the lock is
-- older than 2 minutes (the holder closed the tab without releasing). The client calls it again every 30 s.
create or replace function public.acquire_project_lock(p_project uuid)
returns table (ok boolean, locked_by uuid, locked_by_name text, locked_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  r record;
begin
  if me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if coalesce(public.project_role(p_project), '') not in ('owner', 'editor') then
    raise exception 'no edit access' using errcode = '42501';
  end if;
  update public.projects p set locked_by = me, locked_at = now()
  where p.id = p_project and (p.locked_by is null or p.locked_by = me or p.locked_at is null or p.locked_at < now() - interval '2 minutes')
  returning p.locked_by, p.locked_at into r;
  if found then
    return query select true, me, (select display_name from public.profiles where id = me), r.locked_at;
  else
    return query select false, p.locked_by, pr.display_name, p.locked_at
      from public.projects p left join public.profiles pr on pr.id = p.locked_by where p.id = p_project;
  end if;
end;
$$;

create or replace function public.release_project_lock(p_project uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  update public.projects set locked_by = null, locked_at = null where id = p_project and locked_by = auth.uid();
end;
$$;

-- Who holds the lock, judged by the database clock (browsers' clocks drift). Members only.
create or replace function public.project_lock_status(p_project uuid)
returns table (free boolean, locked_by uuid, locked_by_name text, locked_at timestamptz, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.project_role(p_project) is null then raise exception 'not a member' using errcode = '42501'; end if;
  return query select (p.locked_by is null or p.locked_at is null or p.locked_at < now() - interval '2 minutes'),
    p.locked_by, pr.display_name, p.locked_at, p.updated_at
    from public.projects p left join public.profiles pr on pr.id = p.locked_by where p.id = p_project;
end;
$$;

-- Invite by email. Always answers the same way, whether or not the email has an account.
create or replace function public.invite_project_member(p_project uuid, p_email text, p_role text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  em text := lower(trim(p_email));
  target uuid;
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '42501'; end if;
  if public.project_role(p_project) is distinct from 'owner' then raise exception 'only the owner can share' using errcode = '42501'; end if;
  if p_role not in ('editor', 'viewer') then raise exception 'bad role' using errcode = '22023'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(em) > 254 then raise exception 'bad email' using errcode = '22023'; end if;
  if (select count(*) from public.project_invites where project_id = p_project) >= 50 then
    raise exception 'too many invites' using errcode = '54000';
  end if;
  select id into target from auth.users where lower(email) = em;
  if target is not null then
    if target = auth.uid() then return; end if;
    insert into public.project_members (project_id, user_id, role) values (p_project, target, p_role)
    on conflict (project_id, user_id) do update set role = excluded.role where public.project_members.role <> 'owner';
  else
    insert into public.project_invites (project_id, email, role, invited_by) values (p_project, em, p_role, auth.uid())
    on conflict (project_id, email) do update set role = excluded.role;
  end if;
end;
$$;

-- Record a Checkout result. Called only by the server (service role) from the verified Stripe webhook.
-- Idempotent on the Checkout Session id, and never moves a paid purchase back to pending or failed when Stripe
-- delivers events out of order. Answers 'duplicate_paid' when the buyer already owns the pattern from another session
-- (refund that one by hand).
create or replace function public.record_purchase(
  p_session text, p_pattern uuid, p_buyer uuid, p_intent text, p_amount integer, p_fee integer, p_currency text, p_status text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('pending', 'paid', 'failed', 'refunded') then raise exception 'bad status' using errcode = '22023'; end if;
  insert into public.purchases as u (pattern_id, buyer_id, stripe_checkout_session_id, stripe_payment_intent_id, amount_cents, application_fee_cents, currency, status)
  values (p_pattern, p_buyer, p_session, p_intent, p_amount, p_fee, coalesce(p_currency, 'usd'), p_status)
  on conflict (stripe_checkout_session_id) do update set
    stripe_payment_intent_id = coalesce(excluded.stripe_payment_intent_id, u.stripe_payment_intent_id),
    status = case
      when u.status = 'paid' and excluded.status in ('pending', 'failed') then u.status
      when u.status = 'refunded' then u.status
      when u.status = 'failed' and excluded.status = 'pending' then u.status
      else excluded.status end;
  return 'ok';
exception when unique_violation then
  return 'duplicate_paid';
end;
$$;

-- =====================================================================================================================
-- privileges: start from nothing, grant only what the browser needs
-- =====================================================================================================================
revoke all on public.profiles, public.patterns, public.purchases, public.projects, public.project_members, public.project_invites from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

grant select (id, display_name, stripe_onboarded, created_at) on public.profiles to anon, authenticated;
grant update (display_name) on public.profiles to authenticated;

-- file_path is never granted: only the server reads it, to sign a download for a buyer
grant select (id, creator_id, title, description, category, price_cents, currency, preview_path, style_id, published, created_at, updated_at, search)
  on public.patterns to anon, authenticated;
grant insert (id, title, description, category, price_cents, preview_path, file_path, style_id, published) on public.patterns to authenticated;
grant update (title, description, category, price_cents, preview_path, file_path, style_id, published) on public.patterns to authenticated;
grant delete on public.patterns to authenticated;

grant select (id, pattern_id, buyer_id, amount_cents, application_fee_cents, currency, status, created_at) on public.purchases to authenticated;

grant select on public.projects to authenticated;
grant insert (id, name, data, schema) on public.projects to authenticated;
grant update (name, data, schema) on public.projects to authenticated;
grant delete on public.projects to authenticated;

grant select on public.project_members to authenticated;
grant update (role) on public.project_members to authenticated;
grant delete on public.project_members to authenticated;
grant select on public.project_invites to authenticated;
grant delete on public.project_invites to authenticated;

grant execute on function public.acquire_project_lock(uuid), public.release_project_lock(uuid), public.project_lock_status(uuid), public.invite_project_member(uuid, text, text) to authenticated;
grant execute on function public.record_purchase(text, uuid, uuid, text, integer, integer, text, text) to service_role;
-- used inside policies
grant execute on function public.project_role(uuid), public.shares_project_with(uuid), public.is_public_creator(uuid), public.is_onboarded(uuid), public.pattern_file_has_buyers(text) to anon, authenticated;

-- =====================================================================================================================
-- row level security
-- =====================================================================================================================
alter table public.profiles enable row level security;
alter table public.patterns enable row level security;
alter table public.purchases enable row level security;
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.project_invites enable row level security;

-- profiles: you, people you share a project with, and creators of published patterns
create policy profiles_read on public.profiles for select to anon, authenticated
  using (id = (select auth.uid()) or public.is_public_creator(id) or public.shares_project_with(id));
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- patterns
create policy patterns_read on public.patterns for select to anon, authenticated
  using (published or creator_id = (select auth.uid()));
create policy patterns_insert_own on public.patterns for insert to authenticated
  with check (
    creator_id = (select auth.uid())
    and split_part(file_path, '/', 1) = (select auth.uid())::text
    and (preview_path is null or split_part(preview_path, '/', 1) = (select auth.uid())::text)
    and (not published or public.is_onboarded((select auth.uid())))
  );
create policy patterns_update_own on public.patterns for update to authenticated
  using (creator_id = (select auth.uid()))
  with check (
    creator_id = (select auth.uid())
    and split_part(file_path, '/', 1) = (select auth.uid())::text
    and (preview_path is null or split_part(preview_path, '/', 1) = (select auth.uid())::text)
    and (not published or public.is_onboarded((select auth.uid())))
  );
-- deleting is blocked by the purchases foreign key once someone has bought it (unpublish instead)
create policy patterns_delete_own on public.patterns for delete to authenticated
  using (creator_id = (select auth.uid()));

-- purchases: buyers see their own, creators see sales of their patterns. No insert, update or delete policy at all.
create policy purchases_read on public.purchases for select to authenticated
  using (
    buyer_id = (select auth.uid())
    or exists (select 1 from public.patterns p where p.id = pattern_id and p.creator_id = (select auth.uid()))
  );

-- projects
create policy projects_read on public.projects for select to authenticated
  using (public.project_role(id) is not null);
create policy projects_insert on public.projects for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy projects_update_with_lock on public.projects for update to authenticated
  using (
    public.project_role(id) in ('owner', 'editor')
    and locked_by = (select auth.uid()) and locked_at > now() - interval '2 minutes'
  )
  with check (public.project_role(id) in ('owner', 'editor'));
create policy projects_delete_owner on public.projects for delete to authenticated
  using (owner_id = (select auth.uid()));

-- members: members see the member list; only the owner changes it, and the owner row itself is never changed here
create policy members_read on public.project_members for select to authenticated
  using (public.project_role(project_id) is not null);
create policy members_update_owner on public.project_members for update to authenticated
  using (public.project_role(project_id) = 'owner' and role <> 'owner')
  with check (role in ('editor', 'viewer'));
create policy members_delete on public.project_members for delete to authenticated
  using (role <> 'owner' and (public.project_role(project_id) = 'owner' or user_id = (select auth.uid())));

create policy invites_read_owner on public.project_invites for select to authenticated
  using (public.project_role(project_id) = 'owner');
create policy invites_delete_owner on public.project_invites for delete to authenticated
  using (public.project_role(project_id) = 'owner');

-- =====================================================================================================================
-- public view of the catalogue (no file_path). security_invoker keeps the caller's RLS and column grants.
-- =====================================================================================================================
create view public.public_patterns with (security_invoker = true) as
  select p.id, p.creator_id, pr.display_name as creator_name, p.title, p.description, p.category, p.price_cents,
         p.currency, p.preview_path, p.style_id, p.created_at, p.search
  from public.patterns p join public.profiles pr on pr.id = p.creator_id
  where p.published;
revoke all on public.public_patterns from anon, authenticated;
grant select on public.public_patterns to anon, authenticated;

-- =====================================================================================================================
-- storage
-- =====================================================================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('pattern-previews', 'pattern-previews', true, 1048576, array['image/png', 'image/jpeg', 'image/webp']),
  ('pattern-files', 'pattern-files', false, 5242880, array['application/json'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- previews: public bucket, so reading needs no policy. Writes only into your own folder: <user id>/<file>
create policy previews_insert_own on storage.objects for insert to authenticated
  with check (bucket_id = 'pattern-previews' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy previews_update_own on storage.objects for update to authenticated
  using (bucket_id = 'pattern-previews' and owner_id = (select auth.uid())::text)
  with check (bucket_id = 'pattern-previews' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy previews_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'pattern-previews' and owner_id = (select auth.uid())::text);

-- pattern files: private. The owner writes and reads their own; buyers only ever get a 60 s signed URL from the server.
create policy files_insert_own on storage.objects for insert to authenticated
  with check (bucket_id = 'pattern-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy files_read_own on storage.objects for select to authenticated
  using (bucket_id = 'pattern-files' and owner_id = (select auth.uid())::text);
create policy files_update_own on storage.objects for update to authenticated
  using (bucket_id = 'pattern-files' and owner_id = (select auth.uid())::text)
  with check (bucket_id = 'pattern-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy files_delete_own_unsold on storage.objects for delete to authenticated
  using (bucket_id = 'pattern-files' and owner_id = (select auth.uid())::text and not public.pattern_file_has_buyers(name));
