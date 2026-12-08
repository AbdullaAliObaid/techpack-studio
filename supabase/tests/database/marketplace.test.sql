-- Policy tests. Run with: supabase test db
begin;
select plan(32);

-- three people: a creator (onboarded), a buyer, a stranger
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'creator@example.com'),
  ('22222222-2222-2222-2222-222222222222', 'buyer@example.com'),
  ('33333333-3333-3333-3333-333333333333', 'stranger@example.com');
select is((select count(*)::int from public.profiles), 3, 'signup trigger creates profiles');
update public.profiles set stripe_onboarded = true, stripe_account_id = 'acct_test' where id = '11111111-1111-1111-1111-111111111111';

-- ---------------------------------------------------------------- creator publishes a pattern
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

select lives_ok($$ insert into public.patterns (id, title, category, price_cents, file_path, preview_path, published)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'Boxy tee', 'shirts', 400, '11111111-1111-1111-1111-111111111111/a.techit', '11111111-1111-1111-1111-111111111111/a.png', true) $$,
  'creator can publish a pattern');
select throws_ok($$ insert into public.patterns (title, category, price_cents, file_path) values ('x', 'dresses', 400, '11111111-1111-1111-1111-111111111111/x') $$,
  '23514', null, 'category must be shirts, pants, jackets or hats');
select throws_ok($$ insert into public.patterns (title, category, price_cents, file_path) values ('x', 'hats', 299, '11111111-1111-1111-1111-111111111111/x') $$,
  '23514', null, 'price below $3 is refused');
select throws_ok($$ insert into public.patterns (title, category, price_cents, file_path) values ('x', 'hats', 501, '11111111-1111-1111-1111-111111111111/x') $$,
  '23514', null, 'price above $5 is refused');
select throws_ok($$ insert into public.patterns (title, category, price_cents, file_path) values ('x', 'hats', 400, '22222222-2222-2222-2222-222222222222/x') $$,
  '42501', null, 'file must live in the creator''s own folder');
select throws_ok($$ select file_path from public.patterns $$, '42501', null, 'creator cannot select file_path from the browser either');
select throws_ok($$ select stripe_account_id from public.profiles $$, '42501', null, 'stripe_account_id is not readable from the browser');
select throws_ok($$ insert into public.purchases (pattern_id, buyer_id, stripe_checkout_session_id, amount_cents, application_fee_cents, status)
  values ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'cs_fake', 0, 0, 'paid') $$,
  '42501', null, 'clients cannot insert purchases');

-- ---------------------------------------------------------------- stranger (signed out and signed in)
reset role;
set local role anon;
set local request.jwt.claims = '{}';
select is((select count(*)::int from public.public_patterns), 1, 'anyone can browse published patterns');
select is((select creator_name from public.public_patterns limit 1), 'creator', 'catalogue shows the creator name');
select throws_ok($$ select file_path from public.patterns $$, '42501', null, 'anon cannot read file_path');

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}';
select throws_ok($$ insert into public.patterns (title, category, price_cents, file_path, published) values ('x', 'hats', 400, '33333333-3333-3333-3333-333333333333/x', true) $$,
  '42501', null, 'publishing needs Stripe onboarding first');
update public.patterns set price_cents = 300 where id = 'aaaaaaaa-0000-0000-0000-000000000001';
reset role;
select is((select price_cents from public.patterns where id = 'aaaaaaaa-0000-0000-0000-000000000001'), 400, 'others cannot change a pattern');

-- ---------------------------------------------------------------- purchase recorded by the webhook (service role)
insert into public.purchases (pattern_id, buyer_id, stripe_checkout_session_id, amount_cents, application_fee_cents, status)
values ('aaaaaaaa-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'cs_1', 400, 60, 'paid');
select throws_ok($$ insert into public.purchases (pattern_id, buyer_id, stripe_checkout_session_id, amount_cents, application_fee_cents, status)
  values ('aaaaaaaa-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'cs_2', 400, 60, 'paid') $$,
  '23505', null, 'only one paid purchase per buyer and pattern');

set local role authenticated;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';
select is((select count(*)::int from public.purchases), 1, 'buyer sees their purchase');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}';
select is((select count(*)::int from public.purchases), 0, 'stranger sees no purchases');

-- ---------------------------------------------------------------- shared projects and the edit lock
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
insert into public.projects (id, name, data) values ('bbbbbbbb-0000-0000-0000-000000000001', 'Jacket', '{"v":1}');
select is(public.project_role('bbbbbbbb-0000-0000-0000-000000000001'), 'owner', 'owner becomes a member');
select lives_ok($$ select public.invite_project_member('bbbbbbbb-0000-0000-0000-000000000001', 'BUYER@example.com', 'editor') $$, 'owner invites an editor');
select lives_ok($$ select public.invite_project_member('bbbbbbbb-0000-0000-0000-000000000001', 'new@example.com', 'viewer') $$, 'inviting an unknown email looks the same');
update public.projects set data = '{"v":2}' where id = 'bbbbbbbb-0000-0000-0000-000000000001';
select is((select data ->> 'v' from public.projects where id = 'bbbbbbbb-0000-0000-0000-000000000001'), '1', 'saving without the lock changes nothing');
select is((select ok from public.acquire_project_lock('bbbbbbbb-0000-0000-0000-000000000001')), true, 'owner takes the lock');
select lives_ok($$ update public.projects set data = '{"v":2}' where id = 'bbbbbbbb-0000-0000-0000-000000000001' $$, 'saving with the lock works');
select throws_ok($$ update public.projects set locked_by = null where id = 'bbbbbbbb-0000-0000-0000-000000000001' $$,
  '42501', null, 'lock columns change only through the functions');

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';
select is((select ok from public.acquire_project_lock('bbbbbbbb-0000-0000-0000-000000000001')), false, 'editor cannot take a held lock');
select is((select locked_by_name from public.acquire_project_lock('bbbbbbbb-0000-0000-0000-000000000001')), 'creator', 'editor sees who holds it');
select is((select free from public.project_lock_status('bbbbbbbb-0000-0000-0000-000000000001')), false, 'status shows the lock as taken');
select throws_ok($$ select public.invite_project_member('bbbbbbbb-0000-0000-0000-000000000001', 'x@example.com', 'editor') $$,
  '42501', null, 'only the owner can share');

reset role;
update public.projects set locked_at = now() - interval '3 minutes' where id = 'bbbbbbbb-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claims = '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}';
select is((select ok from public.acquire_project_lock('bbbbbbbb-0000-0000-0000-000000000001')), true, 'a lock older than 2 minutes can be taken over');

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"33333333-3333-3333-3333-333333333333","role":"authenticated"}';
select is((select count(*)::int from public.projects), 0, 'non members cannot see the project');
select throws_ok($$ select public.acquire_project_lock('bbbbbbbb-0000-0000-0000-000000000001') $$, '42501', null, 'non members cannot lock');

reset role;
insert into auth.users (id, email) values ('44444444-4444-4444-4444-444444444444', 'new@example.com');
select is((select role from public.project_members where user_id = '44444444-4444-4444-4444-444444444444'), 'viewer', 'invite turns into membership on signup');

select * from finish();
rollback;
