-- Client search that staff can rely on (#107).
--
-- The old search_clients_by_company fed raw input to to_tsquery and only
-- indexed first/last name, so "Dana Peeters", "helene", an email, or a phone
-- number either raised a swallowed syntax error or matched nothing.
--
-- Matching rules (every whitespace-separated word must match):
--   * names compare with accents, case, spaces and punctuation removed, so
--     "Dana" finds "D'Ana" and "vandenbroeck" finds "Van den Broeck";
--   * email compares case-insensitively;
--   * phone compares digits only, with a Belgian +32 / 0032 prefix folded to 0.
-- A client is always scoped to one salon: a null company returns nothing.

create extension if not exists unaccent with schema extensions;

create or replace function private.client_search_key(value text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select regexp_replace(
    lower(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(value, ''))),
    '[^[:alnum:]]+', '', 'g'
  );
$$;

create or replace function private.client_phone_key(value text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when d like '0032%' then '0' || substr(d, 5)
    when d like '32%' and length(d) >= 10 then '0' || substr(d, 3)
    else d
  end
  from (select regexp_replace(coalesce(value, ''), '[^0-9]+', '', 'g') as d) s;
$$;

revoke all on function private.client_search_key(text) from public;
revoke all on function private.client_phone_key(text) from public;
grant execute on function private.client_search_key(text) to authenticated, service_role;
grant execute on function private.client_phone_key(text) to authenticated, service_role;

-- Stored so a search does not normalize every client of the salon per call.
alter table public.client
  add column if not exists search_name_key text
    generated always as (private.client_search_key(coalesce(first_name, '') || coalesce(last_name, ''))) stored,
  add column if not exists search_phone_key text
    generated always as (private.client_phone_key(phone)) stored;

-- Security invoker on purpose: staff calls go through client RLS, and the
-- edge function checks company access before calling with the service role.
create or replace function public.search_company_clients(
  p_company_id uuid,
  p_search text default '',
  p_location_id uuid default null,
  p_sort text default 'relevance',
  p_descending boolean default false,
  p_limit integer default 25,
  p_offset integer default 0
)
returns table(
  id uuid,
  first_name text,
  last_name text,
  email text,
  phone text,
  created_at timestamptz,
  updated_at timestamptz,
  rank integer,
  total_count bigint
)
language sql
stable
set search_path = ''
as $$
  with input as (
    select
      private.client_search_key(p_search) as term_key,
      private.client_phone_key(p_search) as term_phone,
      lower(btrim(coalesce(p_search, ''))) as term_lower,
      coalesce(array_agg(private.client_search_key(w.word) order by w.n), '{}') as word_keys,
      coalesce(array_agg(lower(w.word) order by w.n), '{}') as word_lowers,
      coalesce(array_agg(private.client_phone_key(w.word) order by w.n), '{}') as word_phones
    from (
      select u.word, u.n
      from unnest(regexp_split_to_array(btrim(coalesce(p_search, '')), '\s+')) with ordinality as u(word, n)
      where u.word <> ''
      order by u.n
      limit 5
    ) w
  ),
  matched as (
    select c.*, i.term_key, i.term_phone, i.term_lower
    from public.client c
    cross join input i
    where c.company_id = p_company_id
      and (
        p_location_id is null
        or exists (
          select 1
          from public.client_location cl
          where cl.client_id = c.id
            and cl.location_id = p_location_id
        )
      )
      and (
        cardinality(i.word_keys) = 0
        or (length(i.term_phone) >= 6 and strpos(c.search_phone_key, i.term_phone) > 0)
        or not exists (
          select 1
          from generate_subscripts(i.word_keys, 1) as k
          where not (
            (i.word_keys[k] <> '' and strpos(c.search_name_key, i.word_keys[k]) > 0)
            or strpos(lower(coalesce(c.email, '')), i.word_lowers[k]) > 0
            or (length(i.word_phones[k]) >= 3 and strpos(c.search_phone_key, i.word_phones[k]) > 0)
          )
        )
      )
  ),
  ranked as (
    select
      m.*,
      case
        when m.term_key = '' then 3
        when m.term_key = m.search_name_key
          or m.term_key = private.client_search_key(m.first_name)
          or m.term_key = private.client_search_key(m.last_name)
          or m.term_lower = lower(coalesce(m.email, '')) then 0
        when starts_with(m.search_name_key, m.term_key)
          or starts_with(private.client_search_key(m.first_name), m.term_key)
          or starts_with(private.client_search_key(m.last_name), m.term_key) then 1
        when starts_with(lower(coalesce(m.email, '')), m.term_lower)
          or (length(m.term_phone) >= 3 and strpos(m.search_phone_key, m.term_phone) > 0) then 2
        else 3
      end as rank
    from matched m
  )
  select
    r.id,
    r.first_name,
    r.last_name,
    r.email,
    r.phone,
    r.created_at,
    r.updated_at,
    r.rank,
    count(*) over () as total_count
  from ranked r
  order by
    case when p_sort = 'relevance' then r.rank end,
    case when not p_descending then
      case p_sort
        when 'last_name' then r.last_name
        when 'email' then r.email
        when 'phone' then r.phone
        else r.first_name
      end
    end asc nulls last,
    case when p_descending then
      case p_sort
        when 'last_name' then r.last_name
        when 'email' then r.email
        when 'phone' then r.phone
        else r.first_name
      end
    end desc nulls last,
    case when not p_descending then r.last_name end asc nulls last,
    case when p_descending then r.last_name end desc nulls last,
    r.id
  limit least(greatest(coalesce(p_limit, 25), 1), 200)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

revoke all on function public.search_company_clients(uuid, text, uuid, text, boolean, integer, integer) from public, anon;
grant execute on function public.search_company_clients(uuid, text, uuid, text, boolean, integer, integer) to authenticated, service_role;

-- Same signature and result shape the client-search edge function already
-- uses; it now delegates to the shared search and never crosses salons.
create or replace function public.search_clients_by_company(search_term text, p_company_id uuid default null::uuid)
returns table(id uuid, first_name text, last_name text, email text, rank real)
language sql
stable
set search_path = ''
as $$
  select s.id, s.first_name, s.last_name, s.email, s.rank::real
  from public.search_company_clients(p_company_id, search_term, null, 'relevance', false, 50, 0) s;
$$;

-- The old full-text search is replaced above; nothing else reads it.
drop function if exists public.search_clients(text);
drop index if exists public.idx_client_search_vector;
alter table public.client drop column if exists search_vector;
