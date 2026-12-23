-- Visites des clients : appareil, navigateur, IP et position (avec leur accord).
create table if not exists public.visits (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  visitor_id text,
  ip         text,
  user_agent text,
  browser    text,
  os         text,
  model      text,
  screen     text,
  language   text,
  timezone   text,
  geo_status text not null check (geo_status in ('ok', 'denied', 'unavailable')),
  latitude   double precision check (latitude between -90 and 90),
  longitude  double precision check (longitude between -180 and 180),
  accuracy   double precision check (accuracy >= 0),
  details    jsonb not null default '{}'::jsonb
);

create index if not exists visits_created_at_idx on public.visits (created_at desc);
create index if not exists visits_visitor_id_idx on public.visits (visitor_id);
create index if not exists visits_ip_idx on public.visits (ip);

-- Vue de l'admin : ajoute le nombre d'appareils différents vus sur la même IP.
create or replace view public.visits_admin with (security_invoker = true) as
select v.*,
  (select count(distinct x.visitor_id) from public.visits x where x.ip = v.ip) as ip_devices
from public.visits v;

-- Suppression groupée : visiteurs entiers et/ou visites précises.
create or replace function public.delete_visits(visitor_ids text[], visit_ids bigint[])
returns integer
language sql
set search_path = ''
as $$
  with deleted as (
    delete from public.visits
    where visitor_id = any (visitor_ids) or id = any (visit_ids)
    returning 1
  )
  select count(*)::integer from deleted;
$$;

-- Sécurité : la clé publique (publishable) n'a aucun accès. Seul le serveur,
-- avec sa clé secrète (rôle service_role), peut lire, écrire et supprimer.
alter table public.visits enable row level security;
revoke all on public.visits, public.visits_admin from anon, authenticated;
revoke all on function public.delete_visits(text[], bigint[]) from public, anon, authenticated;
grant select, insert, delete on public.visits to service_role;
grant select on public.visits_admin to service_role;
grant execute on function public.delete_visits(text[], bigint[]) to service_role;

notify pgrst, 'reload schema';
