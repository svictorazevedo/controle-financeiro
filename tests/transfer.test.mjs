// v3.5: transferências entre contas próprias mexem no saldo, mas não nos totais.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountBalances, monthSummary, trend, budgetStatus, calendarMonth, cardInvoices, cashEvents, movements } from '../js/finance.js';
import { buildReport } from '../js/reports.js';

const tx = (id, date, type, amount_cents, account_id, payment_method = null) => ({ id, date, type, amount_cents, account_id, payment_method, description: id, category_id: null, resident_id: 'r' });
const data = () => ({
  residents: [{ id: 'r', name: 'V', role: 'admin' }], incomes: [], goals: [], recurring: [], categories: [], budgets: [],
  accounts: [
    { id: 'mp', name: 'MP', kind: 'checking', opening_cents: 100000 }, { id: 'in', name: 'Inter', kind: 'checking', opening_cents: 0 },
    { id: 'nu', name: 'Nu', kind: 'credit', opening_cents: 0, closing_day: 26, due_day: 3, pay_account_id: 'mp' },
  ],
  transactions: [
    tx('t1', '2026-12-10', 'expense', 30000, 'mp', 'transfer'), tx('t2', '2026-12-10', 'income', 30000, 'in', 'transfer'),
    tx('gasto', '2026-12-11', 'expense', 5000, 'in', 'pix'), tx('renda', '2026-12-11', 'income', 7000, 'mp'),
    tx('compra', '2026-12-12', 'expense', 20000, 'nu', 'credit'),
    tx('p1', '2026-12-23', 'expense', 20000, 'mp', 'transfer'), tx('p2', '2026-12-23', 'income', 20000, 'nu', 'transfer'),
  ],
});

test('transferência: saldo de cada conta muda, totais não', () => {
  const d = data();
  const bal = Object.fromEntries(accountBalances(d, '2027-01-10').accounts.map((r) => [r.id, r.balance]));
  assert.deepEqual(bal, { mp: 57000, in: 25000, nu: 0 });   // fatura paga adiantada não é descontada de novo
  const s = monthSummary(d, '2026-12');
  assert.equal(s.totals.income, 7000);
  assert.equal(s.totals.expenses, 25000);
  assert.deepEqual(trend(d, '2026-12', 1), [{ month: '2026-12', income: 7000, expenses: 25000 }]);
  assert.equal(budgetStatus(d, '2026-12').unbudgeted, 25000);
  assert.equal(calendarMonth(d, '2026-12').has('2026-12-10'), false);
  assert.equal(movements(d, '2026-12-01', '2026-12-31').length, 3);
});

test('extrato da conta mostra a transferência e fecha com o saldo', () => {
  const r = buildReport('extrato', data(), { from: '2026-12-01', to: '2026-12-31', accountId: 'in' });
  assert.equal(r.footer.balance, 25000);
});

test('pagamento adiantado do cartão abate a fatura e sai no ciclo uma vez só', () => {
  const d = data();
  assert.equal(cardInvoices(d, d.accounts[2])[0].total, 0);
  const outs = cashEvents(d, '2026-12-01', '2027-01-10').filter((e) => e.type === 'expense');
  assert.equal(outs.reduce((s, e) => s + e.amount, 0), 25000);
});
