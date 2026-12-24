-- Testes da 006_planejamento.sql: restrições, isolamento entre casas e permissão.
\set ON_ERROR_STOP on
reset role;
insert into auth.users (id, email) values ('d6000000-0000-0000-0000-0000000000d6', 'dora@d.com'), ('e6000000-0000-0000-0000-0000000000e6', 'eva@e.com');
select t.as_user('d6000000-0000-0000-0000-0000000000d6');
select t.put('houseP', public.create_house('Casa P', 'Dora'));
insert into public.plan_taps (house_id, name, color) values (t.id('houseP'), 'Vitais', '#c42b2b');
select t.put('tapP', (select id from public.plan_taps where house_id = t.id('houseP')));
insert into public.plan_items (house_id, tap_id, year, name, kind, amount_cents, start_month, end_month) values (t.id('houseP'), t.id('tapP'), 2027, 'Luz', 'fixed', 60000, 1, 12);
insert into public.plan_items (house_id, tap_id, year, name, kind) values (t.id('houseP'), t.id('tapP'), 2027, 'Sem valor nem mês', 'once');
insert into public.plan_incomes (house_id, year, name, month_cents) values (t.id('houseP'), 2027, 'Salário', array_fill(100000::bigint, array[12]));
select t.expect_fail(format($$ insert into public.plan_items (house_id, tap_id, year, name, kind, amount_cents) values (%L, %L, 2027, 'Mensal sem meses', 'fixed', 100) $$, t.id('houseP'), t.id('tapP')), 'plan_items_months');
select t.expect_fail(format($$ insert into public.plan_items (house_id, tap_id, year, name, kind, amount_cents, start_month, end_month) values (%L, %L, 2027, 'Invertido', 'fixed', 100, 5, 2) $$, t.id('houseP'), t.id('tapP')), 'plan_items_months');
select t.expect_fail(format($$ insert into public.plan_incomes (house_id, year, name, month_cents) values (%L, 2027, 'Curto', '{1,2}') $$, t.id('houseP')), 'check');
select t.expect_fail(format($$ insert into public.plan_incomes (house_id, year, name, month_cents) values (%L, 2027, 'Negativo', '{-1,0,0,0,0,0,0,0,0,0,0,0}') $$, t.id('houseP')), 'check');
select t.expect_fail(format($$ delete from public.plan_taps where id = %L $$, t.id('tapP')), 'foreign key');
-- outra pessoa, outra casa: não vê e não grava
select t.as_user('e6000000-0000-0000-0000-0000000000e6');
select t.put('houseQ', public.create_house('Casa Q', 'Eva'));
select t.eq('não vê itens alheios', (select count(*)::text from public.plan_items), '0');
select t.eq('não vê entradas alheias', (select count(*)::text from public.plan_incomes), '0');
select t.expect_fail(format($$ insert into public.plan_taps (house_id, name) values (%L, 'Invasora') $$, t.id('houseP')), 'row-level security');
select t.expect_fail(format($$ insert into public.plan_items (house_id, tap_id, year, name, kind) values (%L, %L, 2027, 'Torneira alheia', 'once') $$, t.id('houseQ'), t.id('tapP')), 'foreign key');
reset role;
