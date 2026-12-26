// v3.8: planejamento por prioridades.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planYear, itemYear, itemInMonth, activeInMonth, itemDone, doneInMonth, isPaid, paidPatch, fitStatus } from '../js/planning.js';

const it = (name, kind, amount_cents, start_month, end_month, tap_id = 'a', extra = {}) => ({ name, kind, amount_cents, start_month, end_month, tap_id, year: 2027, status: 'pending', paid_cents: null, ...extra });

test('peso de cada gasto no mês e no ano', () => {
  const luz = it('Luz', 'fixed', 100, 1, 12);
  const acordo = it('Acordo', 'debt', 80, 1, 5);
  const iptu = it('IPTU', 'yearly', 1000, 9, null);
  const semMes = it('Box', 'once', 1500, null, null);
  assert.deepEqual([itemYear(luz), itemYear(acordo), itemYear(iptu), itemYear(semMes)], [1200, 400, 1000, 1500]);
  assert.deepEqual([itemInMonth(acordo, 5), itemInMonth(acordo, 6), itemInMonth(iptu, 9), itemInMonth(iptu, 8), itemInMonth(semMes, 1)], [80, 0, 1000, 0, 0]);
  assert.equal(itemDone({ ...iptu, status: 'paid', paid_cents: 900 }), 1000);
  assert.equal(itemDone({ ...iptu, status: 'partial', paid_cents: 300 }), 300);
});

test('filtro por mês: a lista do mês soma o planejado do mês e inclui o que está sem valor', () => {
  const items = [it('Luz', 'fixed', 100, 1, 12), it('Acordo', 'debt', 80, 1, 2), it('Escola', 'variable', 70, 3, 12), it('TV', 'once', 500, 2, null), it('IPVA', 'yearly', null, 2, null), it('Box', 'once', 300, null, null)];
  const feb = items.filter((i) => activeInMonth(i, 2));
  assert.deepEqual(feb.map((i) => i.name), ['Luz', 'Acordo', 'TV', 'IPVA']);
  assert.equal(feb.reduce((s, i) => s + itemInMonth(i, 2), 0), planYear({ taps: [], items, incomes: [] }, 2027).months[1].planned);
});

test('check de pago: mensal vale por mês, compra única vale inteira, e a conta fecha', () => {
  const luz = it('Luz', 'fixed', 100, 1, 12);
  const tv = it('TV', 'once', 500, 2, null);
  const plan = () => planYear({ taps: [{ id: 'a', position: 0 }], items: [luz, tv], incomes: [] }, 2027);
  Object.assign(luz, paidPatch(luz, 2, true));
  assert.deepEqual([isPaid(luz, 2), isPaid(luz, 1), doneInMonth(luz, 2), doneInMonth(luz, 3)], [true, false, 100, 0]);
  assert.deepEqual([plan().months[1].done, plan().months[1].toPay, plan().done], [100, 500, 100]);
  Object.assign(luz, paidPatch(luz, 1, true));
  Object.assign(tv, paidPatch(tv, 2, true));
  assert.deepEqual(luz.paid_months, [1, 2]);
  assert.deepEqual([plan().months[1].toPay, plan().done, plan().byTap[0].done], [0, 700, 700]);
  Object.assign(luz, paidPatch(luz, 2, false));
  Object.assign(tv, paidPatch(tv, 2, false));
  assert.deepEqual([plan().months[1].done, plan().done], [0, 100]);
  assert.equal(itemDone({ ...luz, paid_months: [1, 2, 9], end_month: 5 }), 200);   // mês fora do período não conta
});

test('cabe, no limite e passou', () => {
  assert.deepEqual([fitStatus(0, 100), fitStatus(89, 100), fitStatus(90, 100), fitStatus(100, 100), fitStatus(101, 100), fitStatus(5, 0)], ['empty', 'ok', 'tight', 'tight', 'over', 'over']);
});

test('plano do ano: meses, acumulado, prioridades e pendências', () => {
  const p = planYear({
    taps: [{ id: 'b', position: 1 }, { id: 'a', position: 0 }],
    items: [it('Luz', 'fixed', 100, 1, 12), it('TV', 'once', 500, 2, null, 'b'), it('Box', 'once', 300, null, null, 'b'), it('Carro', 'once', null, null, null, 'b'), { ...it('Outro ano', 'fixed', 999, 1, 12), year: 2028 }],
    incomes: [{ year: 2027, month_cents: Array(12).fill(400) }, { year: 2028, month_cents: Array(12).fill(9) }],
  }, 2027);
  assert.deepEqual([p.income, p.total, p.left, p.undatedTotal, p.noValue.length], [4800, 2000, 2800, 300, 1]);
  assert.deepEqual(p.months.slice(0, 3).map((m) => [m.planned, m.left, m.accumulated, m.status]), [[100, 300, 300, 'ok'], [600, -200, 100, 'over'], [100, 300, 400, 'ok']]);
  assert.deepEqual(p.byTap.map((t) => [t.tap.id, t.total, t.month(2)]), [['a', 1200, 100], ['b', 800, 500]]);
});
