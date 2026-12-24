-- ============================================================================
-- Controle Financeiro v3.9 — PLANEJAMENTO POR PRIORIDADES.
-- Rode no Supabase (SQL Editor › New query › colar › Run) DEPOIS da 005_keepalive.sql.
-- Só cria tabelas novas (nada é alterado nem apagado). Roda numa transação. Rode uma vez só.
-- É só plano: nenhuma destas tabelas entra em saldos, lançamentos, orçamento ou relatórios.
-- ============================================================================
begin;

-- Prioridade = classificação do gasto por prioridade (ex.: A Necessidades Vitais ... D Supérfluo).
create table public.plan_taps (
  id         uuid primary key default gen_random_uuid(),
  house_id   uuid not null references public.houses(id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 60),
  hint       text check (char_length(hint) <= 200),
  color      text check (color ~ '^#[0-9a-f]{6}$'),
  position   smallint not null default 0 check (position between 0 and 999),
  created_at timestamptz not null default now(),
  unique (id, house_id)
);
create index on public.plan_taps (house_id);

-- Gasto planejado de um ano. fixed/variable/debt: valor de UM mês, de start_month a end_month.
-- once/yearly: valor total, no start_month (null = ainda sem mês). amount_cents null = valor a definir.
create table public.plan_items (
  id           uuid primary key default gen_random_uuid(),
  house_id     uuid not null references public.houses(id) on delete cascade,
  tap_id       uuid not null,
  year         smallint not null check (year between 2000 and 2100),
  name         text not null check (char_length(btrim(name)) between 1 and 120),
  kind         text not null check (kind in ('fixed', 'variable', 'debt', 'once', 'yearly')),
  amount_cents bigint check (amount_cents between 1 and 10000000000),
  start_month  smallint check (start_month between 1 and 12),
  end_month    smallint check (end_month between 1 and 12),
  note         text check (char_length(note) <= 300),
  status       text not null default 'pending' check (status in ('pending', 'partial', 'paid')),
  paid_cents   bigint check (paid_cents between 0 and 10000000000),
  created_at   timestamptz not null default now(),
  foreign key (tap_id, house_id) references public.plan_taps(id, house_id),
  constraint plan_items_months check (case when kind in ('once', 'yearly') then end_month is null
    else start_month is not null and end_month is not null and end_month >= start_month end)
);
create index on public.plan_items (house_id, year);
create index on public.plan_items (tap_id);

-- Entrada prevista: 12 valores, um por mês.
create table public.plan_incomes (
  id          uuid primary key default gen_random_uuid(),
  house_id    uuid not null references public.houses(id) on delete cascade,
  year        smallint not null check (year between 2000 and 2100),
  name        text not null check (char_length(btrim(name)) between 1 and 80),
  month_cents bigint[] not null check (array_ndims(month_cents) = 1 and array_length(month_cents, 1) = 12
    and array_position(month_cents, null) is null and 0 <= all (month_cents) and 10000000000 >= all (month_cents)),
  created_at  timestamptz not null default now()
);
create index on public.plan_incomes (house_id, year);

create trigger keep_house before update on public.plan_taps    for each row execute function public.keep_house_id();
create trigger keep_house before update on public.plan_items   for each row execute function public.keep_house_id();
create trigger keep_house before update on public.plan_incomes for each row execute function public.keep_house_id();

-- Mesma permissão da tela Orçamento: ver = nível 1, editar = nível 2.
alter table public.plan_taps    enable row level security;
alter table public.plan_items   enable row level security;
alter table public.plan_incomes enable row level security;
create policy mfa on public.plan_taps    as restrictive for all to authenticated using (public.mfa_ok()) with check (public.mfa_ok());
create policy mfa on public.plan_items   as restrictive for all to authenticated using (public.mfa_ok()) with check (public.mfa_ok());
create policy mfa on public.plan_incomes as restrictive for all to authenticated using (public.mfa_ok()) with check (public.mfa_ok());
create policy plan_taps_select on public.plan_taps for select to authenticated using (public.perm(house_id, 'orcamento') >= 1);
create policy plan_taps_write  on public.plan_taps for all to authenticated using (public.perm(house_id, 'orcamento') = 2) with check (public.perm(house_id, 'orcamento') = 2);
create policy plan_items_select on public.plan_items for select to authenticated using (public.perm(house_id, 'orcamento') >= 1);
create policy plan_items_write  on public.plan_items for all to authenticated using (public.perm(house_id, 'orcamento') = 2) with check (public.perm(house_id, 'orcamento') = 2);
create policy plan_incomes_select on public.plan_incomes for select to authenticated using (public.perm(house_id, 'orcamento') >= 1);
create policy plan_incomes_write  on public.plan_incomes for all to authenticated using (public.perm(house_id, 'orcamento') = 2) with check (public.perm(house_id, 'orcamento') = 2);

revoke all on public.plan_taps, public.plan_items, public.plan_incomes from public, anon, authenticated;
grant select, insert, update, delete on public.plan_taps, public.plan_items, public.plan_incomes to authenticated;

-- Categorias padrão de contas NOVAS com nomes neutros (as que já existem não mudam).
create or replace function public.seed_house(h uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.accounts (house_id, name, kind, color) values
    (h, 'Conta principal', 'checking', '#2a78d6'), (h, 'Carteira', 'wallet', '#1baf7a')
  on conflict do nothing;
  insert into public.categories (house_id, name, type, color, is_default)
  select h, c.name, 'expense', c.color, true from (values
    ('Moradia', '#2a78d6'), ('Contas (água, luz, internet)', '#eb6834'), ('Mercado', '#1baf7a'),
    ('Alimentação fora', '#eda100'), ('Transporte', '#e87ba4'), ('Saúde', '#008300'), ('Educação', '#6250d6'),
    ('Lazer', '#e34948'), ('Vestuário', '#2a78d6'), ('Dízimo/Doações', '#eb6834'), ('Assinaturas', '#1baf7a'),
    ('Pets', '#eda100'), ('Cuidados pessoais', '#e87ba4'), ('Presentes', '#008300'), ('Outros', '#73726c')) as c(name, color)
  on conflict do nothing;
  insert into public.categories (house_id, name, type, color, is_default)
  select h, c.name, 'income', c.color, true from (values
    ('Salário', '#2a78d6'), ('Freelance e extras', '#1baf7a'), ('Rendimentos', '#6250d6'),
    ('Reembolsos', '#eda100'), ('Outras receitas', '#73726c')) as c(name, color)
  on conflict do nothing;
end $$;
revoke execute on function public.seed_house(uuid) from public, anon, authenticated;

commit;
