// v3.6: quadro Real (dinheiro nas contas) separado da Expectativa (a pagar e reservado).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { realPosition, expectedPosition, accountBalances } from '../js/finance.js';

const tx = (id, date, type, amount_cents, account_id, payment_method = null, installments = null) => ({ id, date, type, amount_cents, account_id, payment_method, installments, description: id });
const data = () => ({
  residents: [], incomes: [], goals: [], categories: [], budgets: [],
  recurring: [{ id: 'net', description: 'Internet', mode: 'fixed', amount_cents: 1000, start_month: '2027-01', active: true, day: 10, account_id: 'mp' }],
  savingsGoals: [{ id: 'g', name: 'Viagem' }], deposits: [{ goal_id: 'g', amount_cents: 500 }],
  accounts: [
    { id: 'mp', kind: 'checking', opening_cents: 100000 }, { id: 'in', kind: 'checking', opening_cents: 2000 },
    { id: 'nu', kind: 'credit', opening_cents: 0, closing_day: 26, due_day: 3, pay_account_id: 'mp' },
  ],
  transactions: [
    tx('pix', '2026-12-10', 'expense', 3000, 'mp', 'pix'), tx('renda', '2026-12-11', 'income', 7000, 'mp'),
    tx('t1', '2026-12-12', 'expense', 4000, 'mp', 'transfer'), tx('t2', '2026-12-12', 'income', 4000, 'in', 'transfer'),
    tx('compra', '2026-12-13', 'expense', 9000, 'nu', 'credit', 3), tx('estimativa', '2026-12-14', 'expense', 1500, null),
    tx('p1', '2026-12-20', 'expense', 3000, 'mp', 'transfer'), tx('p2', '2026-12-20', 'income', 3000, 'nu', 'transfer'),
    tx('futuro', '2027-01-05', 'expense', 800, 'mp', 'boleto'),
  ],
});

test('Real: só o que está nas contas e o que de fato entrou e saiu', () => {
  const r = realPosition(data(), '2026-12', '2026-12-24');
  assert.equal(r.total, 103000);
  assert.equal(r.income, 7000);
  assert.equal(r.spent, 6000);   // pix + fatura paga adiantada; compra no cartão e estimativa ficam fora
  assert.equal(r.events.some((e) => e.id === 'estimativa' || e.id === 'compra'), false);
  assert.equal(realPosition(data(), '2027-01', '2026-12-24').events.length, 0);
});

test('Expectativa: parcelas, fixos, futuros, sem conta e reservado', () => {
  const d = data();
  const x = expectedPosition(d, '2026-12-24');
  assert.deepEqual(x.bills.map((b) => [b.date, b.amount]), [['2027-01-05', 800], ['2027-01-11', 1000], ['2027-02-03', 3000], ['2027-03-03', 3000]].map((v, i) => (i === 1 ? ['2027-01-10', 1000] : v)));
  assert.equal(x.toPay, 800 + 1000 + 6000);
  assert.equal(x.toConfirm, 1500);
  assert.deepEqual(x.covered.map((c) => c.due), ['2027-01-04']);
  assert.equal(x.reserved, 500);
  assert.equal(x.left, 103000 - x.toPay - 1500 - 500);
  assert.equal(accountBalances(d, '2026-12-24').total, 103000 - 6000 - 1500);   // nada sumiu: só foi separado
});
