-- SmartTodo push subscription RLS checks (pgTAP)
-- Run only against a disposable local Supabase database, never production.
BEGIN;
SELECT plan(8);

INSERT INTO auth.users (id,aud,role,email,encrypted_password,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES
('00000000-0000-0000-0000-0000000000d1','authenticated','authenticated','push-a@example.test','','{}','{}',now(),now()),
('00000000-0000-0000-0000-0000000000e1','authenticated','authenticated','push-b@example.test','','{}','{}',now(),now());
-- Profile rows for both users are created by the handle_new_user trigger.
-- B's subscription, seeded as the table owner (bypasses RLS) for cross-user checks.
INSERT INTO public.push_subscriptions (id,user_id,endpoint,p256dh,auth) VALUES
('00000000-0000-0000-0000-0000000000d9','00000000-0000-0000-0000-0000000000e1','https://push.example/b','b-p256dh','b-auth');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1',true);

INSERT INTO public.push_subscriptions (user_id,endpoint,p256dh,auth,user_agent)
VALUES ('00000000-0000-0000-0000-0000000000d1','https://push.example/a','a-p256dh','a-auth','test-agent');
SELECT is((SELECT count(*) FROM public.push_subscriptions WHERE endpoint='https://push.example/a'),1::bigint,'owner inserts own subscription');

SELECT is((SELECT count(*) FROM public.push_subscriptions WHERE endpoint='https://push.example/b'),0::bigint,'other user subscription is hidden');

SELECT throws_ok($$INSERT INTO public.push_subscriptions (user_id,endpoint,p256dh,auth) VALUES ('00000000-0000-0000-0000-0000000000e1','https://push.example/c','c-p256dh','c-auth')$$,'42501',NULL,'insert for another user is denied');

UPDATE public.push_subscriptions SET p256dh='hacked' WHERE id='00000000-0000-0000-0000-0000000000d9';
SELECT is((SELECT p256dh FROM public.push_subscriptions WHERE id='00000000-0000-0000-0000-0000000000d9'),NULL,'foreign subscription update is denied');

DELETE FROM public.push_subscriptions WHERE id='00000000-0000-0000-0000-0000000000d9';
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000e1',true);
SELECT is((SELECT count(*) FROM public.push_subscriptions WHERE id='00000000-0000-0000-0000-0000000000d9'),1::bigint,'foreign subscription delete is denied');

SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000d1',true);
INSERT INTO public.push_subscriptions (user_id,endpoint,p256dh,auth)
VALUES ('00000000-0000-0000-0000-0000000000d1','https://push.example/a','a-p256dh-2','a-auth-2')
ON CONFLICT (user_id, endpoint) DO UPDATE SET p256dh=EXCLUDED.p256dh, auth=EXCLUDED.auth, updated_at=now();
SELECT is((SELECT p256dh FROM public.push_subscriptions WHERE endpoint='https://push.example/a'),'a-p256dh-2','upsert rotates own subscription keys');

DELETE FROM public.push_subscriptions WHERE endpoint='https://push.example/a';
SELECT is((SELECT count(*) FROM public.push_subscriptions WHERE endpoint='https://push.example/a'),0::bigint,'owner deletes own subscription');

RESET ROLE;
SET LOCAL ROLE anon;
SELECT is((SELECT count(*) FROM public.push_subscriptions),0::bigint,'anonymous role sees no subscriptions');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
