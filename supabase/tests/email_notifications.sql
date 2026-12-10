-- SmartTodo email-notification preference checks (pgTAP)
-- Run only against a disposable local Supabase database, never production.
BEGIN;
SELECT plan(3);

INSERT INTO auth.users (id,aud,role,email,encrypted_password,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES
('00000000-0000-0000-0000-000000000b51','authenticated','authenticated','email-a@example.test','','{}','{}',now(),now());

-- The handle_new_user trigger creates the profile row.
SELECT is(
  (SELECT email_notifications FROM public.profiles WHERE id='00000000-0000-0000-0000-000000000b51'),
  false,
  'email notifications default to off'
);

SELECT is(
  has_column_privilege('authenticated','public.profiles','email_notifications','UPDATE'),
  true,
  'authenticated role may update the preference column'
);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000b51',true);
UPDATE public.profiles SET email_notifications = true WHERE id='00000000-0000-0000-0000-000000000b51';
SELECT is(
  (SELECT email_notifications FROM public.profiles WHERE id='00000000-0000-0000-0000-000000000b51'),
  true,
  'owner can opt in to email notifications'
);
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
