-- Testes da 007_pago_por_mes.sql (usa a casa criada em 06_planejamento.sql).
\set ON_ERROR_STOP on
select t.as_user('d6000000-0000-0000-0000-0000000000d6');
select t.eq('começa sem mês pago', (select paid_months::text from public.plan_items where name = 'Luz' and house_id = t.id('houseP')), '{}');
update public.plan_items set paid_months = '{1,2}' where name = 'Luz' and house_id = t.id('houseP');
select t.eq('guarda os meses pagos', (select paid_months::text from public.plan_items where name = 'Luz' and house_id = t.id('houseP')), '{1,2}');
select t.expect_fail(format($$ update public.plan_items set paid_months = '{13}' where house_id = %L $$, t.id('houseP')), 'plan_items_paid_months');
reset role;
