-- v3.4.1 — keepalive do plano grátis.
-- O Supabase pausou o projeto mesmo com o workflow consultando a API a cada 3 dias:
-- as consultas do anônimo eram negadas (401/42501) e não contaram como uso.
-- Esta função faz uma escrita real (uma linha só, sempre a mesma) e responde 200.
create table if not exists public.keepalive (
  id        int primary key default 1 check (id = 1),
  pinged_at timestamptz not null default now(),
  pings     bigint not null default 0
);
alter table public.keepalive enable row level security;  -- sem policies: só a função mexe

create or replace function public.keepalive()
returns timestamptz
language sql
security definer
set search_path = public
as $$
  insert into public.keepalive as k (id, pinged_at, pings) values (1, now(), 1)
  on conflict (id) do update set pinged_at = now(), pings = k.pings + 1
  returning pinged_at;
$$;

revoke all on function public.keepalive() from public;
grant execute on function public.keepalive() to anon, authenticated;
