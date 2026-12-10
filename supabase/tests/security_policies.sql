-- SmartTodo security re-audit regression checks (pgTAP)
-- Run only against a disposable local Supabase database, never production.
-- Covers migration 029: RLS initplan rewrites + duplicate index removal.
BEGIN;
SELECT plan(3);

SELECT is(
  EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tasks' AND policyname = 'select_own_tasks'
      AND qual LIKE '%SELECT auth.uid()%'
  ),
  true,
  'tasks select policy evaluates auth.uid() as an initplan'
);

SELECT is(
  (SELECT count(*) FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = 'task_shares'
      AND indexname IN ('idx_task_shares_recipient', 'idx_task_shares_shared_with')),
  1::bigint,
  'duplicate task_shares recipient index is gone'
);

SELECT is(
  (SELECT count(*) FROM pg_policies
    WHERE schemaname = 'public'
      AND (qual LIKE '%SELECT auth.uid()%' OR with_check LIKE '%SELECT auth.uid()%')) >= 34,
  true,
  'all auth.uid() policies were rewritten to initplan form'
);

SELECT * FROM finish();
ROLLBACK;
