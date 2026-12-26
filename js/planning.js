// Planejamento por prioridades (funções puras, testadas em tests/planning.test.mjs).
// É só plano: nada daqui entra em saldos, lançamentos, orçamento ou relatórios.

export const KINDS = [
  { value: 'fixed', label: 'Fixo mensal' }, { value: 'variable', label: 'Variável mensal' }, { value: 'debt', label: 'Dívida' },
  { value: 'once', label: 'Compra única' }, { value: 'yearly', label: 'Anual' },
];
export const isMonthly = (kind) => kind !== 'once' && kind !== 'yearly';
export const kindLabel = (k) => KINDS.find((x) => x.value === k)?.label ?? k;

/** O gasto acontece nesse mês (1 a 12)? Vale também para gasto ainda sem valor. */
export const activeInMonth = (it, m) => (isMonthly(it.kind) ? m >= it.start_month && m <= it.end_month : it.start_month === m);
/** Quanto o gasto pesa num mês (1 a 12). */
export const itemInMonth = (it, m) => (activeInMonth(it, m) ? Number(it.amount_cents ?? 0) : 0);
export const itemYear = (it) => Number(it.amount_cents ?? 0) * (isMonthly(it.kind) ? it.end_month - it.start_month + 1 : 1);
/** Meses já pagos de um gasto mensal, só os que estão dentro do período dele. */
export const paidMonths = (it) => (it.paid_months ?? []).filter((m) => m >= it.start_month && m <= it.end_month);
/** Está pago? No gasto mensal, vale para o mês pedido; compra única e anual têm uma situação só. */
export const isPaid = (it, m) => (isMonthly(it.kind) ? paidMonths(it).includes(m) : it.status === 'paid');
/** O que muda no gasto ao marcar ou desmarcar o check de pago. */
export function paidPatch(it, m, paid) {
  if (!isMonthly(it.kind)) return { status: paid ? 'paid' : 'pending' };
  const rest = paidMonths(it).filter((x) => x !== m);
  return { paid_months: paid ? [...rest, m].sort((a, b) => a - b) : rest };
}
/** Quanto do planejado já foi pago (pago = o planejado inteiro; parcial = o que pagou, até o planejado; mensal = os meses pagos). */
export const itemDone = (it) => (isMonthly(it.kind) ? paidMonths(it).length * Number(it.amount_cents ?? 0) : it.status === 'paid' ? itemYear(it) : it.status === 'partial' ? Math.min(Number(it.paid_cents ?? 0), itemYear(it)) : 0);

/** Quanto do gasto de um mês já foi pago. */
export function doneInMonth(it, m) {
  if (!activeInMonth(it, m)) return 0;
  return isMonthly(it.kind) ? (isPaid(it, m) ? itemInMonth(it, m) : 0) : itemDone(it);
}

/** over = planejou mais do que entra; tight = usa 90% ou mais; ok = cabe com folga; empty = nada planejado. */
export function fitStatus(planned, income) {
  if (!planned) return 'empty';
  if (planned > income) return 'over';
  return planned >= income * 0.9 ? 'tight' : 'ok';
}

const groups = (items, value) => {
  const g = { fixed: 0, variable: 0, debt: 0, once: 0, yearly: 0 };
  for (const it of items) g[it.kind] += value(it);
  return g;
};

/** Plano do ano: 12 meses com entrada, gasto, sobra e acumulado; totais por prioridade; compras sem mês. */
export function planYear({ taps, items, incomes }, year) {
  const list = items.filter((i) => i.year === year);
  const inc = incomes.filter((i) => i.year === year);
  let acc = 0;
  const months = Array.from({ length: 12 }, (_, k) => {
    const m = k + 1;
    const income = inc.reduce((s, i) => s + Number(i.month_cents[k]), 0);
    const planned = list.reduce((s, i) => s + itemInMonth(i, m), 0);
    const done = list.reduce((s, i) => s + doneInMonth(i, m), 0);
    acc += income - planned;
    return { m, income, planned, done, toPay: planned - done, left: income - planned, accumulated: acc, status: fitStatus(planned, income), byKind: groups(list, (i) => itemInMonth(i, m)) };
  });
  const income = months.reduce((s, x) => s + x.income, 0);
  const total = list.reduce((s, i) => s + itemYear(i), 0);
  const undated = list.filter((i) => !isMonthly(i.kind) && !i.start_month);
  const byTap = [...taps].sort((a, b) => a.position - b.position || (a.created_at < b.created_at ? -1 : 1)).map((tap) => {
    const mine = list.filter((i) => i.tap_id === tap.id);
    const sum = mine.reduce((s, i) => s + itemYear(i), 0);
    return { tap, items: mine, total: sum, share: total ? sum / total : 0, done: mine.reduce((s, i) => s + itemDone(i), 0), month: (m) => mine.reduce((s, i) => s + itemInMonth(i, m), 0) };
  });
  return { year, items: list, incomes: inc, months, byTap, income, total, left: income - total, done: list.reduce((s, i) => s + itemDone(i), 0),
    undated, undatedTotal: undated.reduce((s, i) => s + itemYear(i), 0), noValue: list.filter((i) => !i.amount_cents), byKind: groups(list, itemYear) };
}
