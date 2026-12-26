-- ============================================================================
-- Controle Financeiro v3.13 — CHECK DE PAGO NO PLANO DO ANO.
-- Rode no Supabase (SQL Editor › New query › colar › Run) DEPOIS da 006_planejamento.sql.
-- Só acrescenta uma coluna. Roda numa transação. Rode uma vez só.
-- Gasto mensal (fixed/variable/debt): paid_months guarda os meses já pagos (1 a 12).
-- Compra única e anual continuam usando status.
-- ============================================================================
begin;

alter table public.plan_items add column paid_months smallint[] not null default '{}'
  constraint plan_items_paid_months check (paid_months <@ '{1,2,3,4,5,6,7,8,9,10,11,12}'::smallint[]);

-- Mensal que já estava marcado como pago: todos os meses dele contam como pagos.
update public.plan_items set paid_months = array(select generate_series(start_month::int, end_month::int)::smallint)
  where status = 'paid' and kind in ('fixed', 'variable', 'debt');

commit;
