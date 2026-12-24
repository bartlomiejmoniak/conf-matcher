-- Run with `supabase test db`. Everything happens in one transaction, which is rolled back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(58);

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', 'ann@example.test', '{"full_name": "Ann"}'),
  ('00000000-0000-0000-0000-00000000000b', 'bob@example.test', '{}');

insert into auth.sessions (id, user_id, created_at, updated_at) values
  ('00000000-0000-0000-0000-0000000000fa', '00000000-0000-0000-0000-00000000000a', now(), now()),
  ('00000000-0000-0000-0000-0000000000fb', '00000000-0000-0000-0000-00000000000b', now(), now()),
  ('00000000-0000-0000-0000-0000000000fc', '00000000-0000-0000-0000-00000000000a', now() - interval '91 days', now());

select is((select display_name from profiles where id = '00000000-0000-0000-0000-00000000000a'), 'Ann', 'a new user gets a profile');
select is((select display_name from profiles where id = '00000000-0000-0000-0000-00000000000b'), 'Account', 'the email is never used as a name');

create function pg_temp.sign_in(who text, session text default null) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-0000-0000-00000000000' || who, 'role', 'authenticated',
    'session_id', '00000000-0000-0000-0000-0000000000f' || coalesce(session, who))::text, true);
$$;
/* Keeps the answer, so a test can use its cursor later. */
create function pg_temp.remember(name text, answer jsonb) returns jsonb language sql as $$
  select set_config('test.' || name, answer::text, true)::jsonb;
$$;
create function pg_temp.recall(name text) returns jsonb language sql as $$ select current_setting('test.' || name)::jsonb; $$;

-- ── Ann stores one of everything ─────────────────────────────────────────────────────────────
set local role authenticated;
select pg_temp.sign_in('a');
select pg_temp.remember('first', sync(null, '{
  "follows": [{"kind": "series", "target_id": "iclr"}],
  "papers": [{"id": "p", "title": "Graph nets"}],
  "submissions": [{"id": "s", "paper_id": "p", "venue_id": "iclr-2027", "stage": "Drafting", "outcome": "Pending", "note": "", "created_at": null}],
  "paper_profile": {"topics": ["robotics"]}}'));

select ok((pg_temp.recall('first')->>'full')::boolean, 'a first call is answered in full');
select is(pg_temp.recall('first')->'papers', '[{"id": "p", "title": "Graph nets", "deleted": false}]', 'a stored paper comes back');
select is(pg_temp.recall('first')#>>'{submissions,0,venue_id}', 'iclr-2027', 'a stored submission comes back');
select is(pg_temp.recall('first')->'paper_profile', '{"topics": ["robotics"]}', 'the paper profile comes back');
select is(
  sync((pg_temp.recall('first')->>'cursor')::timestamptz) - 'cursor',
  '{"full": false, "follows": [], "papers": [], "submissions": [], "paper_profile": null}', 'nothing is repeated after the cursor');

-- ── Bob reaches none of it ───────────────────────────────────────────────────────────────────
select pg_temp.sign_in('b');
select is_empty('select * from profiles where display_name = ''Ann''', 'no profile of another user');
select is_empty('select * from follows', 'no follows of another user');
select is_empty('select * from papers', 'no papers of another user');
select is_empty('select * from submissions', 'no submissions of another user');
select is_empty('select * from paper_profile', 'no paper profile of another user');
select is(sync(null)->'papers', '[]', 'sync shows no papers of another user');

select is_empty('update papers set title = ''x'' returning id', 'cannot change another user''s paper');
select is_empty('update submissions set note = ''x'' returning id', 'cannot change another user''s submission');
select is_empty('update follows set deleted_at = now() returning kind', 'cannot change another user''s follows');
select is_empty('update paper_profile set data = ''{}'' returning user_id', 'cannot change another user''s paper profile');
select is_empty('delete from papers returning id', 'cannot delete another user''s paper');
select is_empty('delete from submissions returning id', 'cannot delete another user''s submission');
select is_empty('delete from follows returning kind', 'cannot delete another user''s follows');
select is_empty('delete from paper_profile returning user_id', 'cannot delete another user''s paper profile');
select throws_ok($$insert into follows (user_id, kind, target_id) values ('00000000-0000-0000-0000-00000000000a', 'series', 'x')$$, '42501', null, 'cannot follow as another user');
select throws_ok($$insert into papers (user_id, id, title) values ('00000000-0000-0000-0000-00000000000a', 'x', '')$$, '42501', null, 'cannot add a paper as another user');
select throws_ok($$insert into submissions (user_id, id, paper_id, venue_id, stage, outcome, note) values ('00000000-0000-0000-0000-00000000000a', 'x', 'p', 'v', '', '', '')$$, '42501', null, 'cannot submit as another user');
select throws_ok($$insert into submissions (user_id, id, paper_id, venue_id, stage, outcome, note) values ('00000000-0000-0000-0000-00000000000b', 'x', 'p', 'v', '', '', '')$$, '23503', null, 'cannot attach a submission to another user''s paper');
select throws_ok($$insert into paper_profile (user_id, data) values ('00000000-0000-0000-0000-00000000000a', '{}')$$, '42501', null, 'cannot write another user''s paper profile');
select throws_ok($$update profiles set display_name = 'x'$$, '42501', null, 'profiles are read-only');

-- The same ids as Ann's are simply Bob's own rows.
select is(sync(null, '{"papers": [{"id": "p", "title": "Bob''s"}]}')#>>'{papers,0,title}', 'Bob''s', 'two users may hold the same id');
select pg_temp.sign_in('a');
select is((select title from papers), 'Graph nets', 'and do not touch each other''s');

-- ── Signed out ───────────────────────────────────────────────────────────────────────────────
set local role anon;
select set_config('request.jwt.claims', '{"role": "anon"}', true);
select throws_ok('select * from papers', '42501', null, 'signed out: no table can be read');
select throws_ok('select sync(null)', '42501', null, 'signed out: no sync');
select throws_ok('select delete_account()', '42501', null, 'signed out: nothing to delete');

-- ── Deletions and conflicts ──────────────────────────────────────────────────────────────────
set local role authenticated;
select pg_temp.sign_in('a');
select is(
  sync((pg_temp.recall('first')->>'cursor')::timestamptz, '{"follows": [{"kind": "series", "target_id": "iclr", "deleted": true}]}')->'follows',
  '[{"kind": "series", "target_id": "iclr", "deleted": true}]', 'a deletion is passed on');

select is(
  sync((pg_temp.recall('first')->>'cursor')::timestamptz, '{"submissions": [{"id": "s", "deleted": true}]}')->'papers',
  '[{"id": "p", "title": "Graph nets", "deleted": true}]', 'a paper goes with its last submission');

select is(
  sync((pg_temp.recall('first')->>'cursor')::timestamptz, '{"submissions": [{"id": "s2", "paper_id": "p", "venue_id": "icml-2027"}]}')->'papers',
  '[{"id": "p", "title": "Graph nets", "deleted": false}]', 'a submission sent from another device brings its paper back');

select pg_temp.remember('second', sync(null));
select is(
  sync((pg_temp.recall('second')->>'cursor')::timestamptz, '{"papers": [{"id": "p", "deleted": true}]}')->'papers',
  '[{"id": "p", "title": "Graph nets", "deleted": false}]', 'a paper still submitted somewhere is not deleted, and the device is told');

select is(
  sync(null, '{"submissions": [{"id": "s3", "paper_id": "late", "venue_id": "v"}]}')#>>'{submissions,1,paper_id}',
  'late', 'a submission can arrive before its paper');

select is(
  length(sync(null, jsonb_build_object('submissions', jsonb_build_array(jsonb_build_object(
    'id', 's4', 'paper_id', 'p', 'venue_id', 'v', 'note', repeat('x', 10001)))))#>>'{submissions,2,note}'),
  10000, 'an oversized note is cut, not refused');

-- A request whose answer got lost is sent again. By then another device may have moved on.
select sync(null, '{"papers": [{"id": "p", "title": "Laptop"}]}', 'batch-1');
select sync(null, '{"papers": [{"id": "p", "title": "Phone"}]}', 'batch-2');
select is((select x->>'title' from jsonb_array_elements(sync(null, '{"papers": [{"id": "p", "title": "Laptop"}]}', 'batch-1')->'papers') x where x->>'id' = 'p'), 'Phone', 'a repeated request changes nothing, but is answered');
select is((select title from papers where id = 'p'), 'Phone', 'and the later edit stands');
select sync(null, '{"papers": [{"id": "p", "title": ""}]}');
select is((select title from papers where id = 'p'), 'Phone', 'a blank title never replaces a real one');
select pg_temp.sign_in('b');
select is_empty('select * from batches', 'no request history of another user');
select sync(null, '{"papers": [{"id": "p", "title": "Bob again"}]}', 'batch-1');
select is((select title from papers), 'Bob again', 'another user''s request ids do not count');
select throws_ok(
  $$insert into follows (user_id, kind, target_id) select auth.uid(), 'series', n::text from generate_series(1, 5001) n$$,
  '54000', null, 'the row limit holds outside sync too');
select pg_temp.sign_in('a');

select throws_ok(
  $$select sync(null, jsonb_build_object('papers', (select jsonb_agg(jsonb_build_object('id', n, 'title', '')) from generate_series(1, 1001) n)))$$,
  '54000', null, 'one call takes at most 1000 changes');

-- ── After 90 days ────────────────────────────────────────────────────────────────────────────
update follows set deleted_at = now() - interval '91 days';
select ok((sync(now() - interval '91 days')->>'full')::boolean, 'a device away for longer is answered in full');
select is_empty('select * from follows', 'and old deletion marks are gone');

select pg_temp.sign_in('a');
select sync(null, '{"papers": [{"id": "n", "title": "N"}], "submissions": [{"id": "n", "paper_id": "n", "venue_id": "v", "note": "private"}]}');
select sync(null, '{"submissions": [{"id": "n", "deleted": true}]}');
select is((select note from submissions where id = 'n'), '', 'a deleted note is gone at once');

-- ── A signed token outlives its session ──────────────────────────────────────────────────────
select pg_temp.sign_in('a', 'd');
select is_empty('select * from papers', 'an ended session reads nothing');
select throws_ok('select sync(null)', 'PT401', null, 'an ended session cannot sync');
select throws_ok('select delete_account()', 'PT401', null, 'an ended session cannot delete the account');
select pg_temp.sign_in('a', 'b');
select throws_ok('select sync(null)', 'PT401', null, 'another user''s session does not count');
select pg_temp.sign_in('a', 'c');
select throws_ok('select sync(null)', 'PT401', null, 'a session ends after 90 days');

-- ── No account may fill the shared database ──────────────────────────────────────────────────
select pg_temp.sign_in('a');
select lives_ok(
  $$insert into papers (user_id, id, title) values (auth.uid(), 'big', 'Big');
    insert into submissions (user_id, id, paper_id, venue_id, stage, outcome, note)
    select auth.uid(), 'big' || n, 'big', 'v', '', '', repeat('x', 10000) from generate_series(1, 400) n$$, 'four million characters of notes fit');
select throws_ok(
  $$insert into submissions (user_id, id, paper_id, venue_id, stage, outcome, note)
    select auth.uid(), 'more' || n, 'big', 'v', '', '', repeat('x', 10000) from generate_series(1, 200) n$$, '54000', null, 'six million do not');
select throws_ok(
  $$update submissions set note = repeat('ż', 10000) where user_id = auth.uid()$$, '54000', null, 'nor by editing, and size is counted in bytes');

-- ── Deleting the account ─────────────────────────────────────────────────────────────────────
select delete_account();
reset role;
select is(
  (select count(*)::int from (
    select user_id from follows union all select user_id from papers union all select user_id from submissions
    union all select user_id from paper_profile union all select id from profiles union all select id from auth.users
  ) t(id) where id = '00000000-0000-0000-0000-00000000000a'), 0, 'deleting an account leaves nothing of it');
select is((select count(*)::int from papers), 1, 'and nothing else is touched');

select * from finish();
rollback;
