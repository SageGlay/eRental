-- Browse/search for listings: keyword, category, text location, price range, pricing period, sorting, paging.
-- Runs with the caller's permissions (security invoker), so RLS still applies.
create or replace function public.search_listings(
  p_query text default null,
  p_category smallint default null,
  p_location text default null,
  p_min_price numeric default null,
  p_max_price numeric default null,
  p_period text default null,
  p_sort text default 'relevance',
  p_limit int default 12,
  p_offset int default 0
)
returns table (
  id uuid, title text, price numeric, price_period text, location_text text, status text,
  created_at timestamptz, category_name text, category_slug text, cover_path text, total_count bigint
)
language sql stable security invoker set search_path = '' as $$
  with q as (
    select
      nullif(trim(p_query), '') as raw,
      (select to_tsquery('simple', string_agg(w || ':*', ' & '))
         from (select regexp_split_to_table(lower(regexp_replace(coalesce(p_query, ''), '[^[:alnum:]\s]', ' ', 'g')), '\s+') as w) s
        where w <> '') as tsq
  )
  select l.id, l.title, l.price, l.price_period, l.location_text, l.status, l.created_at,
         c.name, c.slug, ph.storage_path, count(*) over () as total_count
  from public.listings l
  join public.categories c on c.id = l.category_id
  left join lateral (
    select p.storage_path from public.listing_photos p where p.listing_id = l.id order by p.sort_order limit 1
  ) ph on true
  cross join q
  where l.status = 'available'
    and (p_category is null or l.category_id = p_category)
    and (nullif(trim(p_location), '') is null or l.location_text ilike '%' || trim(p_location) || '%')
    and (p_min_price is null or l.price >= p_min_price)
    and (p_max_price is null or l.price <= p_max_price)
    and (p_period is null or l.price_period = p_period)
    and (q.raw is null or (q.tsq is not null and l.search @@ q.tsq) or l.title ilike '%' || q.raw || '%')
  order by
    case when p_sort = 'relevance' and q.raw is not null
      then ts_rank(l.search, coalesce(q.tsq, ''::tsquery)) + case when l.title ilike '%' || q.raw || '%' then 1 else 0 end
    end desc nulls last,
    case when p_sort = 'price_asc' then l.price end asc,
    case when p_sort = 'price_desc' then l.price end desc,
    l.created_at desc
  limit least(greatest(p_limit, 1), 50) offset greatest(p_offset, 0)
$$;

revoke execute on function public.search_listings(text, smallint, text, numeric, numeric, text, text, int, int) from public;
grant execute on function public.search_listings(text, smallint, text, numeric, numeric, text, text, int, int) to anon, authenticated;
