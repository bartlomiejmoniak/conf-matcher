-- Accounts: what a signed-in reader follows and works on. Venue facts stay in data/*.json;
-- venue and series ids are plain text here, and may outlive the record they name.
--
-- Rows are keyed (user_id, id). Ids are made in the browser, so on their own they could collide
-- with, or be guessed from, another user's.

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text not null check (length(display_name) <= 200),
  avatar_url text check (length(avatar_url) <= 2000)
);

create table public.follows (
  user_id uuid not null references auth.users on delete cascade,
  kind text not null check (kind in ('series', 'edition')),
  target_id text not null check (length(target_id) between 1 and 200),
  updated_at timestamptz not null default clock_timestamp(),
  deleted_at timestamptz,
  primary key (user_id, kind, target_id)
);

create table public.papers (
  user_id uuid not null references auth.users on delete cascade,
  id text not null check (length(id) between 1 and 200),
  title text not null check (length(title) <= 500),
  updated_at timestamptz not null default clock_timestamp(),
  deleted_at timestamptz,
  primary key (user_id, id)
);

create table public.submissions (
  user_id uuid not null references auth.users on delete cascade,
  id text not null check (length(id) between 1 and 200),
  paper_id text not null,
  venue_id text not null check (length(venue_id) between 1 and 200),
  stage text not null check (length(stage) <= 200),
  outcome text not null check (length(outcome) <= 200),
  note text not null check (length(note) <= 10000),
  created_at timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  deleted_at timestamptz,
  primary key (user_id, id),
  -- The user is part of the reference, so a submission can only name its own user's paper.
  foreign key (user_id, paper_id) references public.papers (user_id, id) on delete cascade
);
create index submissions_paper on public.submissions (user_id, paper_id);

create table public.paper_profile (
  user_id uuid primary key references auth.users on delete cascade,
  data jsonb not null check (jsonb_typeof(data) = 'object' and length(data::text) <= 20000),
  updated_at timestamptz not null default clock_timestamp()
);

-- Requests already carried out. One whose answer was lost is sent again, possibly days later, and
-- must not undo what another device did in between.
create table public.batches (
  user_id uuid not null references auth.users on delete cascade,
  id text not null check (length(id) between 1 and 200),
  at timestamptz not null default clock_timestamp(),
  primary key (user_id, id)
);

-- ── Access ──────────────────────────────────────────────────────────────────────────────────

/*
 * Who is asking, or null once their session has ended. A signed token stays valid for up to an hour
 * after signing out, so the session behind it is looked up. Sessions end after 90 days at the latest,
 * which matches how long deletions are remembered.
 */
create schema private;
grant usage on schema private to authenticated;
create function private.me() returns uuid language sql stable security definer set search_path = '' as $$
  select s.user_id from auth.sessions s
  where s.id = (auth.jwt()->>'session_id')::uuid and s.user_id = auth.uid() and s.created_at > now() - interval '90 days';
$$;
revoke all on function private.me() from public, anon;
grant execute on function private.me() to authenticated;

alter table public.profiles enable row level security;
alter table public.follows enable row level security;
alter table public.papers enable row level security;
alter table public.submissions enable row level security;
alter table public.paper_profile enable row level security;
alter table public.batches enable row level security;

create policy own on public.profiles for select to authenticated using (id = (select private.me()));
create policy own on public.follows to authenticated using (user_id = (select private.me())) with check (user_id = (select private.me()));
create policy own on public.papers to authenticated using (user_id = (select private.me())) with check (user_id = (select private.me()));
create policy own on public.submissions to authenticated using (user_id = (select private.me())) with check (user_id = (select private.me()));
create policy own on public.paper_profile to authenticated using (user_id = (select private.me())) with check (user_id = (select private.me()));
create policy own on public.batches to authenticated using (user_id = (select private.me())) with check (user_id = (select private.me()));

-- Supabase may grant new tables to both roles by default, so start from nothing.
revoke all on public.profiles, public.follows, public.papers, public.submissions, public.paper_profile, public.batches from public, anon, authenticated;
grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.follows, public.papers, public.submissions, public.paper_profile, public.batches to authenticated;

-- ── Bookkeeping ─────────────────────────────────────────────────────────────────────────────

/* The server's clock, never the device's: sync asks "what changed since", and devices disagree on the time. */
create function public.stamp() returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end $$;

create trigger stamp before insert or update on public.follows for each row execute function public.stamp();
create trigger stamp before insert or update on public.papers for each row execute function public.stamp();
create trigger stamp before insert or update on public.submissions for each row execute function public.stamp();
create trigger stamp before insert or update on public.paper_profile for each row execute function public.stamp();

/* Everyone shares one small database, so no account may fill it: 5000 rows and 5 MB a table. */
create function public.limit_rows() returns trigger language plpgsql set search_path = '' as $$
declare
  held bigint;
  bytes bigint;
begin
  execute format('select count(*), sum(octet_length(t::text)) from public.%I t where user_id = auth.uid()', tg_table_name) into held, bytes;
  if held > 5000 or bytes > 5000000 then
    raise exception 'more than one account may store' using errcode = '54000';
  end if;
  return null;
end $$;

create trigger limit_rows after insert or update on public.follows for each statement execute function public.limit_rows();
create trigger limit_rows after insert or update on public.papers for each statement execute function public.limit_rows();
create trigger limit_rows after insert or update on public.submissions for each statement execute function public.limit_rows();
create trigger limit_rows after insert or update on public.batches for each statement execute function public.limit_rows();

/* Login providers name the same thing differently. The email is never used as a name. */
create function public.create_profile() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}');
begin
  insert into public.profiles (id, display_name, avatar_url) values (
    new.id,
    left(coalesce(nullif(meta->>'full_name', ''), nullif(meta->>'name', ''), nullif(meta->>'user_name', ''), 'Account'), 200),
    left(meta->>'avatar_url', 2000)
  );
  return new;
end $$;

create trigger create_profile after insert on auth.users for each row execute function public.create_profile();

create function public.delete_account() returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from auth.users where id = private.me();
  if not found then
    raise exception 'session ended' using errcode = 'PT401';
  end if;
end $$;

-- ── Sync ────────────────────────────────────────────────────────────────────────────────────

/*
 * One round trip: store what a device changed, return what changed since it last asked.
 *
 * It runs with the caller's rights, so the policies above apply inside it. Calls by one user take
 * turns, and rows are stamped during a turn, so no row can appear behind a cursor already given out.
 * The last change to arrive wins. Deletions are marks for 90 days, so other devices learn of them;
 * a cursor older than that gets everything (`full`), and the device drops what is not listed.
 * A `batch` id seen before means the changes are already in, and only the answer was lost.
 */
create function public.sync(since timestamptz, changes jsonb default '{}', batch text default null) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  me uuid := private.me();
  everything boolean := since is null or since < now() - interval '90 days';
  answer jsonb;
begin
  if me is null then
    -- The API answers 401 to this code.
    raise exception 'session ended' using errcode = 'PT401';
  end if;
  if coalesce(jsonb_array_length(changes->'follows'), 0)
     + coalesce(jsonb_array_length(changes->'papers'), 0)
     + coalesce(jsonb_array_length(changes->'submissions'), 0) > 1000 then
    raise exception 'more than 1000 changes in one call' using errcode = '54000';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(me::text, 0));

  if batch is not null then
    insert into public.batches (user_id, id) values (me, batch) on conflict do nothing;
    if not found then
      changes := '{}';
    end if;
    delete from public.batches where user_id = me and at < greatest(
      now() - interval '90 days',
      (select b.at from public.batches b where b.user_id = me order by b.at desc offset 1000 limit 1));
  end if;

  insert into public.follows (user_id, kind, target_id)
  select me, c.kind, c.target_id
  from jsonb_to_recordset(changes->'follows') as c(kind text, target_id text, deleted boolean)
  where c.deleted is not true
  on conflict (user_id, kind, target_id) do update set deleted_at = null;

  update public.follows f set deleted_at = clock_timestamp()
  from jsonb_to_recordset(changes->'follows') as c(kind text, target_id text, deleted boolean)
  where c.deleted and f.user_id = me and f.kind = c.kind and f.target_id = c.target_id;

  insert into public.papers (user_id, id, title)
  select me, c.id, left(coalesce(c.title, ''), 500)
  from jsonb_to_recordset(changes->'papers') as c(id text, title text, deleted boolean)
  where c.deleted is not true
  -- Blank is what a device shows while it does not know the title, so it never replaces one.
  on conflict (user_id, id) do update set title = coalesce(nullif(excluded.title, ''), papers.title), deleted_at = null;

  -- A submission needs its paper: revive one deleted elsewhere, and stand in for one not yet sent.
  insert into public.papers (user_id, id, title)
  select distinct me, c.paper_id, ''
  from jsonb_to_recordset(changes->'submissions') as c(paper_id text, deleted boolean)
  where c.deleted is not true
  on conflict (user_id, id) do update set deleted_at = null where papers.deleted_at is not null;

  insert into public.submissions (user_id, id, paper_id, venue_id, stage, outcome, note, created_at)
  select me, c.id, c.paper_id, c.venue_id, left(coalesce(c.stage, ''), 200), left(coalesce(c.outcome, ''), 200),
         left(coalesce(c.note, ''), 10000), c.created_at
  from jsonb_to_recordset(changes->'submissions') as c(
    id text, paper_id text, venue_id text, stage text, outcome text, note text, created_at timestamptz, deleted boolean)
  where c.deleted is not true
  on conflict (user_id, id) do update set
    paper_id = excluded.paper_id, venue_id = excluded.venue_id, stage = excluded.stage,
    outcome = excluded.outcome, note = excluded.note, deleted_at = null;

  -- Only the mark is needed; what was written there goes at once.
  update public.submissions s set deleted_at = clock_timestamp(), note = ''
  from jsonb_to_recordset(changes->'submissions') as c(id text, deleted boolean)
  where c.deleted and s.user_id = me and s.id = c.id;

  -- A paper exists through its submissions. One another device just sent somewhere is not deleted;
  -- touching the row returns it to the device that tried. One that lost its last submission goes.
  update public.papers p set deleted_at = case
    when exists (select from public.submissions s where s.user_id = me and s.paper_id = p.id and s.deleted_at is null) then null
    else clock_timestamp() end
  where p.user_id = me and p.id in (
    select c.id from jsonb_to_recordset(changes->'papers') as c(id text, deleted boolean) where c.deleted
    union
    select s.paper_id from public.submissions s
    join jsonb_to_recordset(changes->'submissions') as c(id text, deleted boolean) on c.id = s.id
    where c.deleted and s.user_id = me
  );

  if changes ? 'paper_profile' then
    insert into public.paper_profile (user_id, data) values (me, changes->'paper_profile')
    on conflict (user_id) do update set data = excluded.data;
  end if;

  delete from public.follows where user_id = me and deleted_at < now() - interval '90 days';
  delete from public.submissions where user_id = me and deleted_at < now() - interval '90 days';
  delete from public.papers p where user_id = me and deleted_at < now() - interval '90 days'
    and not exists (select from public.submissions s where s.user_id = me and s.paper_id = p.id);

  select jsonb_build_object(
    'full', everything,
    'follows', (select coalesce(jsonb_agg(jsonb_build_object(
        'kind', kind, 'target_id', target_id, 'deleted', deleted_at is not null) order by updated_at), '[]')
      from public.follows where user_id = me and case when everything then deleted_at is null else updated_at > since end),
    'papers', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', id, 'title', title, 'deleted', deleted_at is not null) order by updated_at), '[]')
      from public.papers where user_id = me and case when everything then deleted_at is null else updated_at > since end),
    'submissions', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', id, 'paper_id', paper_id, 'venue_id', venue_id, 'stage', stage, 'outcome', outcome, 'note', note,
        'created_at', created_at, 'deleted', deleted_at is not null) order by updated_at), '[]')
      from public.submissions where user_id = me and case when everything then deleted_at is null else updated_at > since end),
    'paper_profile', (select data from public.paper_profile where user_id = me and (everything or updated_at > since)),
    'cursor', clock_timestamp()::text
  ) into answer;
  return answer;
end $$;

revoke all on function public.stamp(), public.limit_rows(), public.create_profile(), public.delete_account(), public.sync(timestamptz, jsonb, text) from public, anon, authenticated;
grant execute on function public.delete_account(), public.sync(timestamptz, jsonb, text) to authenticated;
