-- ============================================================================
-- Controle Financeiro v3.4 — FORMA DE PAGAMENTO, CARTÕES (fechamento/vencimento/parcelas) e CICLO DO SALÁRIO.
-- Rode no Supabase (SQL Editor › New query › colar › Run) DEPOIS da 003_compras.sql.
-- Só acrescenta colunas opcionais (nada é apagado). Roda numa transação: se der erro, nada muda.
-- Rode uma vez só.
-- ============================================================================
begin;

-- Cartão de crédito: dia de fechamento e de vencimento da fatura, conta que paga a fatura e desde quando
-- o sistema considera a fatura paga por essa conta (faturas anteriores foram pagas fora do sistema).
alter table public.accounts
  add column closing_day    smallint check (closing_day between 1 and 31),
  add column due_day        smallint check (due_day between 1 and 31),
  add column pay_account_id uuid,
  add column billing_since  date check (billing_since between '2000-01-01' and '2100-12-31'),
  add constraint accounts_card_days check ((closing_day is null) = (due_day is null)),
  add constraint accounts_card_only check (closing_day is null or kind = 'credit'),
  add constraint accounts_pay_account_fk foreign key (pay_account_id, house_id)
    references public.accounts(id, house_id) on delete set null (pay_account_id);

-- Lançamento: como foi pago e em quantas parcelas (parcelas só no cartão).
alter table public.transactions
  add column payment_method text check (payment_method in ('pix', 'debit', 'cash', 'credit', 'boleto', 'transfer', 'other')),
  add column installments   smallint check (installments between 1 and 48),
  add constraint transactions_installments_credit check (installments is null or installments = 1 or payment_method = 'credit');

-- Renda fixa que cai no "último dia útil do mês" (feriados calculados no site).
alter table public.incomes
  add column day_rule text check (day_rule in ('last_business_day'));

commit;
