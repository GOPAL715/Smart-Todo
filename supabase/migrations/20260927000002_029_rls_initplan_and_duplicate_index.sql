-- Migration 029: RLS initplan rewrite + duplicate index drop (security re-audit)
--
-- Supabase advisors flagged (auth_rls_initplan): policies calling
-- auth.uid() bare are re-evaluated per row. Recreating every affected
-- policy with (select auth.uid()) lets Postgres evaluate it once as an
-- InitPlan. Expressions are otherwise unchanged (generated from the
-- live pg_policies catalog after migration 028); semantics are covered
-- by the existing RLS pgTAP suites.
--
-- Also drops idx_task_shares_shared_with, a byte-identical duplicate of
-- idx_task_shares_recipient (advisor duplicate_index).

DROP INDEX IF EXISTS public.idx_task_shares_shared_with;

DROP POLICY IF EXISTS "delete_own_notifications" ON public.notifications;
CREATE POLICY "delete_own_notifications" ON public.notifications AS PERMISSIVE FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "insert_own_notifications" ON public.notifications;
CREATE POLICY "insert_own_notifications" ON public.notifications AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "select_own_notifications" ON public.notifications;
CREATE POLICY "select_own_notifications" ON public.notifications AS PERMISSIVE FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "update_own_notifications" ON public.notifications;
CREATE POLICY "update_own_notifications" ON public.notifications AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "insert_own_profile" ON public.profiles;
CREATE POLICY "insert_own_profile" ON public.profiles AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = id);

DROP POLICY IF EXISTS "select_own_profile" ON public.profiles;
CREATE POLICY "select_own_profile" ON public.profiles AS PERMISSIVE FOR SELECT TO authenticated
  USING ((select auth.uid()) = id);

DROP POLICY IF EXISTS "update_own_profile" ON public.profiles;
CREATE POLICY "update_own_profile" ON public.profiles AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((select auth.uid()) = id)
  WITH CHECK ((select auth.uid()) = id);

DROP POLICY IF EXISTS "push_subscriptions_delete_own" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions_delete_own" ON public.push_subscriptions AS PERMISSIVE FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "push_subscriptions_insert_own" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions_insert_own" ON public.push_subscriptions AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "push_subscriptions_select_own" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions_select_own" ON public.push_subscriptions AS PERMISSIVE FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "push_subscriptions_update_own" ON public.push_subscriptions;
CREATE POLICY "push_subscriptions_update_own" ON public.push_subscriptions AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "delete_subtasks" ON public.subtasks;
CREATE POLICY "delete_subtasks" ON public.subtasks AS PERMISSIVE FOR DELETE TO authenticated
  USING (EXISTS ( SELECT 1
   FROM tasks t
  WHERE ((t.id = subtasks.task_id) AND ((t.user_id = (select auth.uid())) OR (EXISTS ( SELECT 1
           FROM task_shares s
          WHERE ((s.task_id = t.id) AND (s.shared_with = (select auth.uid())) AND (s.permission = 'EDIT'::text))))))));

DROP POLICY IF EXISTS "insert_subtasks" ON public.subtasks;
CREATE POLICY "insert_subtasks" ON public.subtasks AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (EXISTS ( SELECT 1
   FROM tasks t
  WHERE ((t.id = subtasks.task_id) AND ((t.user_id = (select auth.uid())) OR (EXISTS ( SELECT 1
           FROM task_shares s
          WHERE ((s.task_id = t.id) AND (s.shared_with = (select auth.uid())) AND (s.permission = 'EDIT'::text))))))));

DROP POLICY IF EXISTS "select_subtasks" ON public.subtasks;
CREATE POLICY "select_subtasks" ON public.subtasks AS PERMISSIVE FOR SELECT TO authenticated
  USING (EXISTS ( SELECT 1
   FROM tasks t
  WHERE ((t.id = subtasks.task_id) AND ((t.user_id = (select auth.uid())) OR (EXISTS ( SELECT 1
           FROM task_shares s
          WHERE ((s.task_id = t.id) AND (s.shared_with = (select auth.uid())) AND (s.permission = ANY (ARRAY['VIEW'::text, 'EDIT'::text])))))))));

DROP POLICY IF EXISTS "update_subtasks" ON public.subtasks;
CREATE POLICY "update_subtasks" ON public.subtasks AS PERMISSIVE FOR UPDATE TO authenticated
  USING (EXISTS ( SELECT 1
   FROM tasks t
  WHERE ((t.id = subtasks.task_id) AND ((t.user_id = (select auth.uid())) OR (EXISTS ( SELECT 1
           FROM task_shares s
          WHERE ((s.task_id = t.id) AND (s.shared_with = (select auth.uid())) AND (s.permission = 'EDIT'::text))))))))
  WITH CHECK (EXISTS ( SELECT 1
   FROM tasks t
  WHERE ((t.id = subtasks.task_id) AND ((t.user_id = (select auth.uid())) OR (EXISTS ( SELECT 1
           FROM task_shares s
          WHERE ((s.task_id = t.id) AND (s.shared_with = (select auth.uid())) AND (s.permission = 'EDIT'::text))))))));

DROP POLICY IF EXISTS "delete_own_tags" ON public.tags;
CREATE POLICY "delete_own_tags" ON public.tags AS PERMISSIVE FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "insert_own_tags" ON public.tags;
CREATE POLICY "insert_own_tags" ON public.tags AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "select_own_tags" ON public.tags;
CREATE POLICY "select_own_tags" ON public.tags AS PERMISSIVE FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "update_own_tags" ON public.tags;
CREATE POLICY "update_own_tags" ON public.tags AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "delete_own_reminders" ON public.task_reminders;
CREATE POLICY "delete_own_reminders" ON public.task_reminders AS PERMISSIVE FOR DELETE TO authenticated
  USING (EXISTS ( SELECT 1
   FROM tasks
  WHERE ((tasks.id = task_reminders.task_id) AND (tasks.user_id = (select auth.uid())))));

DROP POLICY IF EXISTS "insert_own_reminders" ON public.task_reminders;
CREATE POLICY "insert_own_reminders" ON public.task_reminders AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (EXISTS ( SELECT 1
   FROM tasks
  WHERE ((tasks.id = task_reminders.task_id) AND (tasks.user_id = (select auth.uid())))));

DROP POLICY IF EXISTS "select_own_reminders" ON public.task_reminders;
CREATE POLICY "select_own_reminders" ON public.task_reminders AS PERMISSIVE FOR SELECT TO authenticated
  USING (EXISTS ( SELECT 1
   FROM tasks
  WHERE ((tasks.id = task_reminders.task_id) AND (tasks.user_id = (select auth.uid())))));

DROP POLICY IF EXISTS "update_own_reminders" ON public.task_reminders;
CREATE POLICY "update_own_reminders" ON public.task_reminders AS PERMISSIVE FOR UPDATE TO authenticated
  USING (EXISTS ( SELECT 1
   FROM tasks
  WHERE ((tasks.id = task_reminders.task_id) AND (tasks.user_id = (select auth.uid())))))
  WITH CHECK (EXISTS ( SELECT 1
   FROM tasks
  WHERE ((tasks.id = task_reminders.task_id) AND (tasks.user_id = (select auth.uid())))));

DROP POLICY IF EXISTS "select_own_task_shares" ON public.task_shares;
CREATE POLICY "select_own_task_shares" ON public.task_shares AS PERMISSIVE FOR SELECT TO authenticated
  USING ((shared_with = (select auth.uid())) OR (shared_by = (select auth.uid())));

DROP POLICY IF EXISTS "delete_task_tags" ON public.task_tags;
CREATE POLICY "delete_task_tags" ON public.task_tags AS PERMISSIVE FOR DELETE TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM tasks t
  WHERE ((t.id = task_tags.task_id) AND (t.user_id = (select auth.uid()))))) OR ((EXISTS ( SELECT 1
   FROM (tasks t
     JOIN task_shares s ON ((s.task_id = t.id)))
  WHERE ((t.id = task_tags.task_id) AND (s.shared_with = (select auth.uid())) AND (s.permission = 'EDIT'::text)))) AND (EXISTS ( SELECT 1
   FROM tags g
  WHERE ((g.id = task_tags.tag_id) AND (g.user_id = (select auth.uid())))))));

DROP POLICY IF EXISTS "insert_task_tags" ON public.task_tags;
CREATE POLICY "insert_task_tags" ON public.task_tags AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((EXISTS ( SELECT 1
   FROM tasks t
  WHERE ((t.id = task_tags.task_id) AND ((t.user_id = (select auth.uid())) OR (EXISTS ( SELECT 1
           FROM task_shares s
          WHERE ((s.task_id = t.id) AND (s.shared_with = (select auth.uid())) AND (s.permission = 'EDIT'::text)))))))) AND (EXISTS ( SELECT 1
   FROM tags g
  WHERE ((g.id = task_tags.tag_id) AND (g.user_id = (select auth.uid()))))));

DROP POLICY IF EXISTS "select_task_tags" ON public.task_tags;
CREATE POLICY "select_task_tags" ON public.task_tags AS PERMISSIVE FOR SELECT TO authenticated
  USING (EXISTS ( SELECT 1
   FROM tasks t
  WHERE ((t.id = task_tags.task_id) AND ((t.user_id = (select auth.uid())) OR (EXISTS ( SELECT 1
           FROM task_shares s
          WHERE ((s.task_id = t.id) AND (s.shared_with = (select auth.uid())) AND (s.permission = ANY (ARRAY['VIEW'::text, 'EDIT'::text])))))))));

DROP POLICY IF EXISTS "update_task_tags" ON public.task_tags;
CREATE POLICY "update_task_tags" ON public.task_tags AS PERMISSIVE FOR UPDATE TO authenticated
  USING (EXISTS ( SELECT 1
   FROM tasks t
  WHERE ((t.id = task_tags.task_id) AND ((t.user_id = (select auth.uid())) OR (EXISTS ( SELECT 1
           FROM task_shares s
          WHERE ((s.task_id = t.id) AND (s.shared_with = (select auth.uid())) AND (s.permission = 'EDIT'::text))))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM tasks t
  WHERE ((t.id = task_tags.task_id) AND ((t.user_id = (select auth.uid())) OR (EXISTS ( SELECT 1
           FROM task_shares s
          WHERE ((s.task_id = t.id) AND (s.shared_with = (select auth.uid())) AND (s.permission = 'EDIT'::text)))))))) AND (EXISTS ( SELECT 1
   FROM tags g
  WHERE ((g.id = task_tags.tag_id) AND (g.user_id = (select auth.uid()))))));

DROP POLICY IF EXISTS "delete_own_tasks" ON public.tasks;
CREATE POLICY "delete_own_tasks" ON public.tasks AS PERMISSIVE FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "insert_own_tasks" ON public.tasks;
CREATE POLICY "insert_own_tasks" ON public.tasks AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "select_own_tasks" ON public.tasks;
CREATE POLICY "select_own_tasks" ON public.tasks AS PERMISSIVE FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "select_tasks_shared_with_me" ON public.tasks;
CREATE POLICY "select_tasks_shared_with_me" ON public.tasks AS PERMISSIVE FOR SELECT TO authenticated
  USING (EXISTS ( SELECT 1
   FROM task_shares s
  WHERE ((s.task_id = tasks.id) AND (s.shared_with = (select auth.uid())))));

DROP POLICY IF EXISTS "update_own_tasks" ON public.tasks;
CREATE POLICY "update_own_tasks" ON public.tasks AS PERMISSIVE FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS "update_tasks_shared_with_me" ON public.tasks;
CREATE POLICY "update_tasks_shared_with_me" ON public.tasks AS PERMISSIVE FOR UPDATE TO authenticated
  USING (EXISTS ( SELECT 1
   FROM task_shares s
  WHERE ((s.task_id = tasks.id) AND (s.shared_with = (select auth.uid())) AND (s.permission = 'EDIT'::text))))
  WITH CHECK (EXISTS ( SELECT 1
   FROM task_shares s
  WHERE ((s.task_id = tasks.id) AND (s.shared_with = (select auth.uid())) AND (s.permission = 'EDIT'::text) AND (s.shared_by = tasks.user_id))));
