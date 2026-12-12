-- The booking widget runs without login and needs a salon's saved widget
-- styles. company_integrations also holds integration credentials, so the
-- widget reads the styles through this function instead of a table policy.
create or replace function public.booking_widget_theme(p_company_id uuid)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select ci.config -> 'styles'
  from public.company_integrations ci
  where ci.company_id = p_company_id
    and ci.integration_type = 'booking'
    and jsonb_typeof(ci.config -> 'styles') = 'object'
  order by ci.updated_at desc nulls last, ci.created_at desc
  limit 1;
$$;

revoke all on function public.booking_widget_theme(uuid) from public;
grant execute on function public.booking_widget_theme(uuid) to anon, authenticated, service_role;


-- No edge function calls the rate limiter anymore, and stripe_event has had
-- no writer since the payment webhook stopped using it.
drop function public.check_rate_limit(text, integer, integer);
drop table public.rate_limit_counter;
drop table public.stripe_event;


-- No policy lets anon write, and truncate, references and trigger are not
-- covered by row-level security, so these privileges only widen what a
-- leaked or misused API role could do.
revoke insert, update, delete, truncate, references, trigger on all tables in schema public from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;

alter default privileges for role postgres in schema public
  revoke insert, update, delete, truncate, references, trigger on tables from anon;
alter default privileges for role postgres in schema public
  revoke truncate, references, trigger on tables from authenticated;
