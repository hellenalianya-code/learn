-- LearnReach: keep the Supabase project awake (7 Dec 2026).
-- Supabase pauses free-plan projects after about a week without use. The GitHub workflow
-- .github/workflows/keep-awake.yml calls this function every 2 days so that never happens.
-- It reads no data: it only returns the server time. Run once in Supabase → SQL Editor. Safe to run again.

create or replace function public.keep_alive() returns timestamptz
  language sql stable security invoker set search_path = public
as $$ select now() $$;

revoke all on function public.keep_alive() from public;
grant execute on function public.keep_alive() to anon, authenticated;
