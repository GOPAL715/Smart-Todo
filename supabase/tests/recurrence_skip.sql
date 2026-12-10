-- SmartTodo recurring-occurrence skip checks (pgTAP)
-- Run only against a disposable local Supabase database, never production.
BEGIN;
SELECT plan(4);

INSERT INTO auth.users (id,aud,role,email,encrypted_password,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) VALUES
('00000000-0000-0000-0000-000000000a51','authenticated','authenticated','skip-a@example.test','','{}','{}',now(),now());

-- Series root occurrence (completed, ended) and its successor, which the
-- user skipped: cancelled with skip_generates_next set (migration 028).
INSERT INTO public.tasks (id,user_id,title,task_date,start_time,end_time,start_datetime,end_datetime,duration_minutes,status,recurrence,series_id,schedule_timezone,series_timezone_locked)
VALUES
('00000000-0000-0000-0000-000000000a52','00000000-0000-0000-0000-000000000a51','Series root',CURRENT_DATE-3,'09:00','10:00',now()-interval '3 days',now()-interval '3 days'+interval '1 hour',60,'COMPLETED','DAILY','00000000-0000-0000-0000-000000000a52','Asia/Kolkata',true),
('00000000-0000-0000-0000-000000000a53','00000000-0000-0000-0000-000000000a51','Series root',CURRENT_DATE-2,'09:00','10:00',now()-interval '2 days',now()-interval '2 days'+interval '1 hour',60,'CANCELLED','DAILY','00000000-0000-0000-0000-000000000a52','Asia/Kolkata',true);
UPDATE public.tasks SET skip_generates_next = true WHERE id='00000000-0000-0000-0000-000000000a53';

SELECT public.materialize_recurring_tasks();

SELECT is((SELECT count(*) FROM public.tasks
  WHERE series_id='00000000-0000-0000-0000-000000000a52'
    AND start_datetime = (SELECT start_datetime + interval '1 day' FROM public.tasks WHERE id='00000000-0000-0000-0000-000000000a53')),1::bigint,'skipped occurrence generates the next one');

SELECT is((SELECT status FROM public.tasks
  WHERE series_id='00000000-0000-0000-0000-000000000a52'
    AND start_datetime = (SELECT start_datetime + interval '1 day' FROM public.tasks WHERE id='00000000-0000-0000-0000-000000000a53')),'PENDING','generated occurrence starts pending');

-- A plain cancel (no skip flag) ends the series: no fourth occurrence.
UPDATE public.tasks SET status='CANCELLED'
WHERE series_id='00000000-0000-0000-0000-000000000a52' AND status='PENDING';
SELECT public.materialize_recurring_tasks();
SELECT is((SELECT count(*) FROM public.tasks WHERE series_id='00000000-0000-0000-0000-000000000a52'),3::bigint,'plain cancel ends the series');

SELECT public.materialize_recurring_tasks();
SELECT is((SELECT count(*) FROM public.tasks WHERE series_id='00000000-0000-0000-0000-000000000a52'),3::bigint,'repeated ticks stay idempotent after skip and cancel');

SELECT * FROM finish();
ROLLBACK;
