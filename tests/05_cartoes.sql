-- Testes da 004_cartoes_ciclo.sql: colunas novas, restrições e chave da conta pagadora.
\set ON_ERROR_STOP on
reset role;
insert into auth.users (id, email) values ('c4000000-0000-0000-0000-0000000000c4', 'cris@c.com');
select t.as_user('c4000000-0000-0000-0000-0000000000c4');
select t.put('houseK', public.create_house('Casa K', 'Cris'));
select t.put('contaK', (select id from public.accounts where house_id = t.id('houseK') and name = 'Conta principal'));

-- cartão com fechamento/vencimento pagando pela conta principal
insert into public.accounts (house_id, name, kind, closing_day, due_day, pay_account_id, billing_since)
values (t.id('houseK'), 'Roxinho', 'credit', 3, 10, t.id('contaK'), '2026-12-01');
select t.put('cartaoK', (select id from public.accounts where house_id = t.id('houseK') and name = 'Roxinho'));
select t.eq('cartão salvo', (select closing_day || '/' || due_day from public.accounts where id = t.id('cartaoK')), '3/10');
select t.expect_fail(format($$ insert into public.accounts (house_id, name, kind, closing_day) values (%L, 'Só fechamento', 'credit', 3) $$, t.id('houseK')), 'accounts_card_days');
select t.expect_fail(format($$ insert into public.accounts (house_id, name, kind, closing_day, due_day) values (%L, 'Conta com fatura', 'checking', 3, 10) $$, t.id('houseK')), 'accounts_card_only');
select t.expect_fail(format($$ update public.accounts set closing_day = 40, due_day = 10 where id = %L $$, t.id('cartaoK')), 'check');

-- lançamentos: forma de pagamento e parcelas
insert into public.transactions (house_id, account_id, description, amount_cents, date, payment_method, installments)
values (t.id('houseK'), t.id('cartaoK'), 'TV', 300000, '2026-11-20', 'credit', 10);
insert into public.transactions (house_id, account_id, description, amount_cents, date, payment_method)
values (t.id('houseK'), t.id('contaK'), 'Sorvete', 1500, '2026-11-21', 'pix');
select t.eq('parcelas salvas', (select installments::text from public.transactions where description = 'TV'), '10');
select t.expect_fail(format($$ insert into public.transactions (house_id, description, amount_cents, date, payment_method) values (%L, 'x', 100, '2026-11-01', 'cheque') $$, t.id('houseK')), 'check');
select t.expect_fail(format($$ insert into public.transactions (house_id, description, amount_cents, date, payment_method, installments) values (%L, 'x', 100, '2026-11-01', 'pix', 3) $$, t.id('houseK')), 'transactions_installments_credit');

-- renda no último dia útil
insert into public.incomes (house_id, resident_id, description, amount_cents, kind, start_month, day_rule)
values (t.id('houseK'), public.my_resident(t.id('houseK')), 'Salário', 500000, 'recurring', '2026-11', 'last_business_day');
select t.expect_fail(format($$ update public.incomes set day_rule = 'quinto_dia' where house_id = %L $$, t.id('houseK')), 'check');

-- excluir a conta que paga a fatura limpa a referência (não bloqueia)
delete from public.transactions where account_id = t.id('contaK');
delete from public.incomes where house_id = t.id('houseK');
update public.accounts set pay_account_id = null where id = t.id('cartaoK');
update public.accounts set pay_account_id = t.id('contaK') where id = t.id('cartaoK');
delete from public.accounts where id = t.id('contaK');
select t.eq('referência limpa', coalesce((select pay_account_id::text from public.accounts where id = t.id('cartaoK')), 'null'), 'null');
reset role;
