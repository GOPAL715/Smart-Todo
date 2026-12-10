-- Migration 030: opt-in email reminders
--
-- Email is a second fan-out channel next to Web Push (027): the
-- process-reminders Edge Function emails a per-user digest of the
-- notifications it just created, but only to users who opted in.
--
-- profiles.email_notifications defaults to false (opt-in, never opt-out)
-- and is writable by the owner through the same profile-update path as
-- timezone. Column-level grants in this schema are explicit (see 001/029 notes),
-- so the UPDATE grant for the new column is declared here or PostgREST
-- would reject the preference write with 403.

alter table public.profiles
  add column if not exists email_notifications boolean not null default false;

grant update (email_notifications) on public.profiles to authenticated;
