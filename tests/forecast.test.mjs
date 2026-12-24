// v3.7: projeção do saldo e dos gastos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { balanceForecast, monthlyForecast, dailyPace, sameDayIn } from '../js/finance.js';

const tx = (id, date, type, amount_cents, account_id, payment_method = null, installments = null) => ({ id, date, type, amount_cents, account_id, payment_method, installments, description: id });
const data = () => ({
  residents: [], goals: [], categories: [], budgets: [], recurring: [],
  incomes: [{ id: 'sal', description: 'Salário', amount_cents: 50000, kind: 'recurring', start_month: '2027-01', day: 10, account_id: 'mp' }],
  accounts: [{ id: 'mp', kind: 'checking', opening_cents: 100000 }, { id: 'nu', kind: 'credit', opening_cents: 0, closing_day: 26, due_day: 3, pay_account_id: 'mp' }],
  transactions: [
    tx('a', '2026-12-05', 'expense', 10000, 'mp', 'pix'), tx('b', '2026-12-20', 'expense', 10000, 'mp', 'pix'),
    tx('t', '2026-12-20', 'expense', 7000, 'mp', 'transfer'), tx('sem', '2026-12-21', 'expense', 9999, null),
    tx('c', '2026-12-10', 'expense', 6000, 'nu', 'credit', 2),
  ],
});

test('ritmo: só o que saiu das contas, sem transferência, cartão nem sem conta', () => {
  assert.deepEqual(dailyPace(data(), '2026-12-24'), { days: 20, perDay: 1000 });
  assert.equal(dailyPace(data(), '2026-12-10'), null);
});

test('saldo previsto: conhecido e com o ritmo', () => {
  const f = balanceForecast(data(), '2026-12-24', sameDayIn('2026-12-24', 3));
  assert.equal(f.start, 73000);
  assert.equal(f.at('2027-01-08').known, 73000 - 3000);
  assert.equal(f.at('2027-01-08').likely, 73000 - 3000 - 15000);
  assert.equal(f.at('2027-01-24').known, 73000 - 3000 + 50000);
  assert.equal(f.series.at(-1).date, '2027-03-24');
});

test('gastos por mês somam cadastrado e dia a dia', () => {
  const m = monthlyForecast(data(), '2026-12-24', 2);
  assert.deepEqual(m.map((x) => [x.month, x.known, x.everyday, x.total, x.income]), [['2027-01', 3000, 31000, 34000, 50000], ['2027-02', 3000, 28000, 31000, 50000]]);
  assert.equal(sameDayIn('2026-12-31', 2), '2027-02-28');
});
