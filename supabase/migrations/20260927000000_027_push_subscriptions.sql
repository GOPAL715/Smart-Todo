-- Migration 027: Web Push subscriptions + per-notification push tracking
--
-- The process-reminders Edge Function creates in-app notifications
-- (migration 001+). This adds the second delivery channel: a browser push
-- subscription per device, so the same reminder can also surface as a
-- system notification when the app is closed.
--
-- 1. public.push_subscriptions
--    - user_id references the caller's profile row (removed with it)
--    - endpoint/p256dh/auth are the Push API subscription fields
--    - unique (user_id, endpoint): one row per browser per account, so a
--      shared device signed into a second account keeps its own row
--      instead of fighting over the globally-unique endpoint
--    - RLS: owner-scoped select/insert/update/delete for `authenticated`;
--      no anon access. The Edge Function reads rows with the service role.
--
-- 2. public.notifications.push_sent_at
--    - stamped by the Edge Function after it has fanned a notification out
--      to push, so overlapping scheduler ticks do not re-send it
--    - partial index on the unsent tail the sender scans each tick

create table if not exists public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  endpoint   text not null,
  p256dh     text not null,
  auth       text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint push_subscriptions_user_endpoint_key unique (user_id, endpoint)
);

create index if not exists push_subscriptions_user_id_idx
  on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;

create policy push_subscriptions_select_own
  on public.push_subscriptions
  for select
  to authenticated
  using (auth.uid() = user_id);

create policy push_subscriptions_insert_own
  on public.push_subscriptions
  for insert
  to authenticated
  with check (auth.uid() = user_id);

create policy push_subscriptions_update_own
  on public.push_subscriptions
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy push_subscriptions_delete_own
  on public.push_subscriptions
  for delete
  to authenticated
  using (auth.uid() = user_id);

alter table public.notifications
  add column if not exists push_sent_at timestamptz;

create index if not exists notifications_push_pending_idx
  on public.notifications (created_at)
  where push_sent_at is null;
