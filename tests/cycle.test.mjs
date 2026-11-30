// v3.4: dias úteis, cartões (fechamento/vencimento/parcelas) e ciclo do salário.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { easter, holidays, isBusinessDay, nextBusinessDay, lastBusinessDay } from '../js/workdays.js';
import {
  invoiceOf, splitInstallments, cardInvoices, invoiceStatus, accountBalances, cycleFor, cycleSummary, cashEvents, incomeDate, automaticFor,
} from '../js/finance.js';

test('Páscoa e feriados móveis', () => {
  assert.equal(easter(2026), '2026-04-05');
  assert.equal(easter(2027), '2027-03-28');
  const h = holidays(2026);
  for (const d of ['2026-02-16', '2026-02-17', '2026-04-03', '2026-06-04', '2026-04-08', '2026-11-20', '2026-12-31']) assert.ok(h.has(d), d);
  assert.equal(isBusinessDay('2026-11-30'), true);   // segunda
  assert.equal(isBusinessDay('2026-12-05'), false);  // sábado
});

test('último dia útil e próximo dia útil', () => {
  assert.equal(lastBusinessDay('2026-11'), '2026-11-30');
  assert.equal(lastBusinessDay('2026-12'), '2026-12-30');  // 31/12 sem expediente bancário
  assert.equal(lastBusinessDay('2026-10'), '2026-10-30');  // 31 é sábado
  assert.equal(lastBusinessDay('2027-01'), '2027-01-29');  // 31 é domingo
  assert.equal(nextBusinessDay('2026-12-05'), '2026-12-07');
  assert.equal(nextBusinessDay('2026-12-07'), '2026-12-07');
  assert.equal(incomeDate({ day_rule: 'last_business_day', day: null }, '2026-12'), '2026-12-30');
  assert.equal(incomeDate({ day: 5 }, '2026-12'), '2026-12-05');
});

test('fatura de cada compra', () => {
  const nu = { closing_day: 3, due_day: 10 };
  assert.deepEqual(invoiceOf(nu, '2026-11-02'), { key: '2026-11', closing: '2026-11-03', due: '2026-11-10' });
  assert.deepEqual(invoiceOf(nu, '2026-11-03'), { key: '2026-12', closing: '2026-12-03', due: '2026-12-10' });  // no dia do fechamento: próxima
  assert.equal(invoiceOf(nu, '2026-11-20', 1).due, '2027-01-11');  // 10/01/2027 é domingo
  const inter = { closing_day: 28, due_day: 5 };   // vence no mês seguinte ao fechamento
  assert.deepEqual(invoiceOf(inter, '2026-11-27'), { key: '2026-11', closing: '2026-11-28', due: '2026-12-07' });
  const fim = { closing_day: 31, due_day: 8 };     // fechamento 31 em mês curto = último dia
  assert.equal(invoiceOf(fim, '2026-02-27').closing, '2026-02-28');
  assert.deepEqual(splitInstallments(10000, 3), [3334, 3333, 3333]);
  assert.equal(invoiceStatus({ closing: '2026-12-03', due: '2026-12-10' }, '2026-12-01'), 'open');
  assert.equal(invoiceStatus({ closing: '2026-12-03', due: '2026-12-10' }, '2026-12-05'), 'closed');
  assert.equal(invoiceStatus({ closing: '2026-12-03', due: '2026-12-10' }, '2026-12-11'), 'paid');
});

const base = () => ({
  residents: [{ id: 'eu', name: 'Eu', role: 'admin' }],
  accounts: [
    { id: 'cc', name: 'Banco', kind: 'checking', opening_cents: 0 },
    { id: 'nu', name: 'Roxinho', kind: 'credit', opening_cents: 0, closing_day: 3, due_day: 10 },
  ],
  categories: [],
  incomes: [{ id: 'sal', resident_id: 'eu', account_id: 'cc', description: 'Salário', amount_cents: 500000, kind: 'recurring', start_month: '2026-11', day: null, day_rule: 'last_business_day' }],
  goals: [], recurring: [], budgets: [],
  transactions: [
    { id: 'pix', type: 'expense', account_id: 'cc', payment_method: 'pix', description: 'Mercado', amount_cents: 20000, date: '2026-11-30' },
    { id: 'tv', type: 'expense', account_id: 'nu', payment_method: 'credit', installments: 3, description: 'TV', amount_cents: 30000, date: '2026-11-20' },
    { id: 'luz', type: 'expense', account_id: 'cc', payment_method: 'boleto', description: 'Luz (atrasada)', amount_cents: 15000, date: '2026-12-03' },
    { id: 'sorv', type: 'expense', account_id: 'nu', payment_method: 'credit', description: 'Sorvete', amount_cents: 5000, date: '2026-12-05' },
  ],
});

test('faturas com parcelas', () => {
  const d = base();
  const inv = cardInvoices(d, d.accounts[1]);
  assert.deepEqual(inv.map((i) => [i.key, i.due, i.total]), [
    ['2026-12', '2026-12-10', 10000],
    ['2027-01', '2027-01-11', 15000],
    ['2027-02', '2027-02-10', 10000],
  ]);
  assert.deepEqual(inv[1].items.map((x) => [x.description, x.part, x.parts, x.value]), [['TV', 2, 3, 10000], ['Sorvete', null, null, 5000]]);
});

test('estorno abate e o crédito passa para a fatura seguinte', () => {
  const d = base();
  d.transactions.push({ id: 'est', type: 'income', account_id: 'nu', description: 'Estorno', amount_cents: 20000, date: '2026-12-06' });
  assert.deepEqual(cardInvoices(d, d.accounts[1]).map((i) => i.total), [10000, 0, 5000]);
});

test('fatura paga no vencimento pela conta; antes de billing_since foi paga fora', () => {
  const d = base();
  const at = (data, date) => Object.fromEntries(accountBalances(data, date).accounts.map((r) => [r.id, r.balance]));
  assert.deepEqual(at(d, '2026-12-09'), { cc: 465000, nu: -35000 });
  assert.deepEqual(at(d, '2026-12-10'), { cc: 455000, nu: -25000 });
  const d2 = base();
  d2.accounts[1].billing_since = '2026-12-15';
  assert.deepEqual(at(d2, '2026-12-10'), { cc: 465000, nu: -25000 });
  const d3 = base();
  d3.accounts[1].pay_account_id = 'cart';
  d3.accounts.push({ id: 'cart', name: 'Outro banco', kind: 'checking', opening_cents: 0 });
  assert.deepEqual(at(d3, '2026-12-10'), { cc: 465000, nu: -25000, cart: -10000 });
});

test('cartão sem fechamento cadastrado continua como conta comum', () => {
  const d = base();
  d.accounts[1].closing_day = null;
  d.accounts[1].due_day = null;
  assert.equal(cardInvoices(d, d.accounts[1]).length, 0);
  assert.equal(accountBalances(d, '2026-12-10').accounts.find((r) => r.id === 'nu').balance, -35000);
  assert.ok(cashEvents(d, '2026-11-01', '2026-11-30').some((e) => e.id === 'tv'));
});

test('ciclo do salário: do último dia útil até a véspera do próximo', () => {
  const d = base();
  assert.deepEqual((({ start, end, next, month }) => ({ start, end, next, month }))(cycleFor(d, '2026-12-05')),
    { start: '2026-11-30', end: '2026-12-29', next: '2026-12-30', month: '2026-11' });
  assert.equal(cycleFor(d, '2026-12-30').start, '2026-12-30');
  // sem renda fixa: mês do calendário
  const nada = { ...base(), incomes: [] };
  assert.equal(cycleFor(nada, '2026-12-05').start, '2026-12-01');
  assert.equal(automaticFor(d, '2026-12')[0].date, '2026-12-30');
});

test('resumo do ciclo: o que já saiu, o que vai sair e quanto sobra por dia', () => {
  const d = base();
  const c = cycleSummary(d, '2026-12-05', '2026-12-05');
  assert.equal(c.income, 500000);
  assert.equal(c.spent, 35000);                // Pix 30/11 + conta atrasada paga 03/12
  assert.equal(c.toPay, 10000);                // fatura do cartão que vence 10/12 (1ª parcela da TV)
  assert.equal(c.left, 455000);
  assert.equal(c.daysLeft, 25);
  assert.equal(c.perDay, 18200);
  assert.deepEqual(c.pending.map((e) => e.description), ['Fatura Roxinho']);
  assert.deepEqual(c.byVia, [{ via: 'pix', amount: 20000 }, { via: 'boleto', amount: 15000 }, { via: 'card', amount: 10000 }]);
  // o sorvete de 05/12 no cartão vence em 11/01: fica para o ciclo seguinte
  assert.ok(!c.events.some((e) => e.description === 'Sorvete'));
});
