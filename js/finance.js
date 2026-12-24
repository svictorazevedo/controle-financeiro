// Cálculos financeiros (funções puras, testadas em tests/finance.test.mjs).
// Tudo em centavos (inteiros); percentuais em pontos-base (1000 = 10%); datas 'AAAA-MM-DD'; meses 'AAAA-MM'.
//
// Dois tipos de movimento:
//  - lançamentos (tabela transactions): entradas e despesas com data, conta e categoria;
//  - automáticos: rendas fixas (incomes) e descontos automáticos (recurring), que "acontecem"
//    sozinhos todo mês no dia informado (dia 1 se não houver).

import { lastBusinessDay, nextBusinessDay } from './workdays.js';

export const monthIndex = (m) => {
  const [y, mm] = m.split('-').map(Number);
  return y * 12 + (mm - 1);
};
export const indexToMonth = (i) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
export const addMonths = (m, n) => indexToMonth(monthIndex(m) + n);
export const applyPercent = (baseCents, bp) => Math.round((baseCents * bp) / 10000);
export const daysInMonth = (m) => {
  const [y, mm] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mm, 0)).getUTCDate();
};
export const dateFor = (m, day) => `${m}-${String(Math.min(Math.max(day || 1, 1), daysInMonth(m))).padStart(2, '0')}`;
export function addDays(date, n) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const pct = (bp) => `${(bp / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;

/** Um desconto automático vale no mês? Parcelas somem depois da última. */
export function recurringOccurrence(rule, month) {
  if (!rule.active) return null;
  const idx = monthIndex(month) - monthIndex(rule.start_month);
  if (idx < 0) return null;
  if (rule.end_month && monthIndex(month) > monthIndex(rule.end_month)) return null;
  if (rule.installments && idx >= rule.installments) return null;
  return { installment: rule.installments ? idx + 1 : null };
}

export function incomeActive(inc, month) {
  if (inc.kind === 'once') return inc.start_month === month;
  if (monthIndex(month) < monthIndex(inc.start_month)) return false;
  return !inc.end_month || monthIndex(month) <= monthIndex(inc.end_month);
}

/** Dia em que a renda entra no mês: dia fixo ou "último dia útil" (feriados em workdays.js). */
export const incomeDate = (inc, month) => (inc.day_rule === 'last_business_day' ? lastBusinessDay(month) : dateFor(month, inc.day));

// Índice dos lançamentos por mês (calculado uma vez por lista).
const txIndexCache = new WeakMap();
function txByMonth(data) {
  const list = data.transactions ?? [];
  let idx = txIndexCache.get(list);
  if (!idx) {
    idx = new Map();
    for (const t of list) {
      const m = t.date.slice(0, 7);
      if (!idx.has(m)) idx.set(m, []);
      idx.get(m).push(t);
    }
    txIndexCache.set(list, idx);
  }
  return idx;
}

const txMovement = (t) => ({
  id: t.id, source: 'tx', type: t.type ?? 'expense', date: t.date, description: t.description,
  amount: Number(t.amount_cents), residentId: t.resident_id ?? null, accountId: t.account_id ?? null,
  categoryId: t.category_id ?? null, attachment: t.attachment_path ?? null, createdBy: t.created_by ?? null,
  paymentMethod: t.payment_method ?? null, installments: t.installments ?? null,
});

/** Renda do mês por morador (fixas + entradas lançadas) — base do dízimo e dos objetivos em %. */
export function incomeBase(data, month) {
  const byResident = new Map();
  let total = 0;
  const add = (rid, v) => {
    total += v;
    if (rid) byResident.set(rid, (byResident.get(rid) ?? 0) + v);
  };
  for (const i of data.incomes) if (incomeActive(i, month)) add(i.resident_id, Number(i.amount_cents));
  for (const t of txByMonth(data).get(month) ?? []) if (t.type === 'income' && !isTransfer(t)) add(t.resident_id, Number(t.amount_cents));
  return { byResident, total };
}

/** Movimentos automáticos do mês (rendas fixas e descontos), cada um com a data em que acontece. */
export function automaticFor(data, month) {
  const out = [];
  for (const i of data.incomes) {
    if (!incomeActive(i, month)) continue;
    out.push({
      id: `auto:i:${i.id}:${month}`, source: 'auto', origin: 'income', refId: i.id, type: 'income',
      date: incomeDate(i, month), description: i.description, amount: Number(i.amount_cents),
      detail: i.kind === 'recurring' ? 'Receita fixa' : 'Receita prevista',
      residentId: i.resident_id, accountId: i.account_id ?? null, categoryId: i.category_id ?? null,
    });
  }
  let base = null;
  for (const r of data.recurring) {
    const occ = recurringOccurrence(r, month);
    if (!occ) continue;
    let amount;
    let detail;
    if (r.mode === 'percent') {
      base ??= incomeBase(data, month);
      amount = applyPercent(r.resident_id ? (base.byResident.get(r.resident_id) ?? 0) : base.total, r.percent_bp);
      detail = `${pct(r.percent_bp)} da receita`;
    } else {
      amount = Number(r.amount_cents);
      detail = occ.installment ? `Parcela ${occ.installment}/${r.installments}` : 'Fixo mensal';
    }
    if (amount <= 0) continue;
    out.push({
      id: `auto:r:${r.id}:${month}`, source: 'auto', origin: 'recurring', refId: r.id, type: 'expense',
      date: dateFor(month, r.day), description: r.description, amount, detail,
      residentId: r.resident_id ?? null, accountId: r.account_id ?? null, categoryId: r.category_id ?? null,
    });
  }
  return out;
}

/**
 * Transferência entre contas próprias (payment_method = 'transfer'): uma despesa numa conta e uma entrada na outra.
 * Mexe no saldo de cada conta, mas não é gasto nem renda: fica fora de todos os totais.
 */
export const isTransfer = (x) => (x.paymentMethod ?? x.payment_method) === 'transfer';

/**
 * Todos os movimentos (lançados + automáticos) entre duas datas, inclusive, em ordem de data.
 * Transferências só vêm com { transfers: true } (saldos, extrato, faturas e lista de lançamentos).
 */
export function movements(data, from, to, { automatic = true, transfers = false } = {}) {
  const out = [];
  const idx = txByMonth(data);
  for (let i = monthIndex(from.slice(0, 7)); i <= monthIndex(to.slice(0, 7)); i++) {
    const m = indexToMonth(i);
    for (const t of idx.get(m) ?? []) if (t.date >= from && t.date <= to && (transfers || !isTransfer(t))) out.push(txMovement(t));
    if (automatic) for (const a of automaticFor(data, m)) if (a.date >= from && a.date <= to) out.push(a);
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}
export const signed = (mv) => (mv.type === 'income' ? mv.amount : -mv.amount);
export function sumBy(list) {
  let income = 0;
  let expense = 0;
  for (const m of list) {
    if (m.type === 'income') income += m.amount;
    else expense += m.amount;
  }
  return { income, expense, balance: income - expense };
}

/** Categoria "raiz" (a mãe, se for subcategoria). */
export function topCategory(categories, id) {
  const c = categories.find((x) => x.id === id);
  if (!c) return null;
  return c.parent_id ? categories.find((x) => x.id === c.parent_id) ?? c : c;
}

/**
 * Resumo do mês.
 * @param data { residents, incomes, goals, recurring, categories, transactions } — linhas do banco
 */
export function monthSummary(data, month) {
  const resName = new Map(data.residents.map((r) => [r.id, r.name]));
  const catLabel = (id) => topCategory(data.categories, id)?.name ?? 'Sem categoria';

  const all = movements(data, `${month}-01`, dateFor(month, 31));
  const automatic = all.filter((x) => x.source === 'auto' && x.type === 'expense').map((a) => ({
    ...a, resident: a.residentId ? resName.get(a.residentId) : 'Compartilhado', category: catLabel(a.categoryId),
  }));
  const incomes = all.filter((x) => x.source === 'auto' && x.type === 'income').map((i) => ({
    ...i, resident: resName.get(i.residentId) ?? '—', kind: data.incomes.find((x) => x.id === i.refId)?.kind,
  }));
  const incomeTx = all.filter((x) => x.source === 'tx' && x.type === 'income').map((t) => ({
    ...t, resident: t.residentId ? resName.get(t.residentId) ?? 'Pessoa removida' : 'Compartilhado', category: catLabel(t.categoryId),
  })).reverse();
  const expenses = all.filter((x) => x.source === 'tx' && x.type === 'expense').map((e) => ({
    ...e, resident: e.residentId ? resName.get(e.residentId) ?? 'Pessoa removida' : 'Compartilhado', category: catLabel(e.categoryId),
  })).reverse();

  const base = incomeBase(data, month);
  const totalIncome = base.total;
  const totalAutomatic = automatic.reduce((s, a) => s + a.amount, 0);
  const totalLaunched = expenses.reduce((s, e) => s + e.amount, 0);
  const totalExpenses = totalAutomatic + totalLaunched;
  const outflows = [...expenses, ...automatic];

  const byCat = new Map();
  for (const x of outflows) byCat.set(x.category, (byCat.get(x.category) ?? 0) + x.amount);
  const expensesByCategory = [...byCat].map(([category, amount]) => ({
    category, amount, color: data.categories.find((c) => c.name === category && !c.parent_id && (c.type ?? 'expense') === 'expense')?.color ?? null,
  })).sort((a, b) => b.amount - a.amount);

  const residents = data.residents.map((r) => {
    const income = base.byResident.get(r.id) ?? 0;
    const goals = data.goals.filter((g) => g.resident_id === r.id).map((g) => ({
      id: g.id, name: g.name, percentBp: g.percent_bp, target: applyPercent(income, g.percent_bp),
    }));
    return {
      id: r.id, name: r.name, role: r.role, hasLogin: r.user_id != null, income,
      spent: outflows.filter((x) => x.residentId === r.id).reduce((s, x) => s + x.amount, 0),
      goals, goalsPercentBp: goals.reduce((s, g) => s + g.percentBp, 0), goalsTotal: goals.reduce((s, g) => s + g.target, 0),
    };
  });

  return {
    month,
    totals: {
      income: totalIncome,             // RECEITAS DO MÊS (fixas + lançadas)
      incomeLaunched: incomeTx.reduce((s, i) => s + i.amount, 0),
      expenses: totalExpenses,         // DESPESAS DO MÊS (lançadas + automáticas)
      expensesLaunched: totalLaunched,
      automatic: totalAutomatic,
      balance: totalIncome - totalExpenses,
      goals: residents.reduce((s, r) => s + r.goalsTotal, 0),
    },
    incomes, incomeTx, automatic, expenses, expensesByCategory, residents, movements: all,
  };
}

/** Receitas x despesas dos últimos n meses (até o mês informado). */
export function trend(data, month, n = 6) {
  const out = [];
  for (let k = n - 1; k >= 0; k--) {
    const m = addMonths(month, -k);
    const s = sumBy(movements(data, `${m}-01`, dateFor(m, 31)));
    out.push({ month: m, income: s.income, expenses: s.expense });
  }
  return out;
}

/** Primeiro mês com algum movimento (para calcular saldos desde o começo). */
function firstMonth(data) {
  let first = null;
  const see = (m) => {
    if (m && (!first || m < first)) first = m;
  };
  for (const t of data.transactions ?? []) see(t.date.slice(0, 7));
  for (const i of data.incomes) see(i.start_month);
  for (const r of data.recurring) see(r.start_month);
  return first;
}

/**
 * Saldo de cada conta numa data: saldo inicial + entradas − despesas (lançadas e automáticas) até a data.
 * Movimentos sem conta aparecem numa linha "Sem conta" (id null), para o total bater.
 */
export function accountBalances(data, date) {
  const rows = new Map(data.accounts.map((a) => [a.id, { account: a, id: a.id, balance: Number(a.opening_cents ?? 0), income: 0, expense: 0 }]));
  const none = { account: null, id: null, balance: 0, income: 0, expense: 0 };
  const from = firstMonth(data);
  if (from && from <= date.slice(0, 7)) {
    for (const mv of movements(data, `${from}-01`, date, { transfers: true })) {
      const row = rows.get(mv.accountId) ?? none;
      row.balance += signed(mv);
      if (mv.type === 'income') row.income += mv.amount;
      else row.expense += mv.amount;
    }
  }
  // Cartões com fechamento/vencimento: no vencimento a fatura é paga pela conta escolhida (transferência,
  // não é gasto novo). Faturas que venceram antes de "billing_since" foram pagas fora do sistema.
  const payDefault = defaultPayAccount(data)?.id;
  for (const card of data.accounts) {
    if (!isCard(card)) continue;
    const pay = rows.get(card.pay_account_id ?? payDefault);
    for (const inv of cardInvoices(data, card)) {
      if (inv.due > date || !inv.total) continue;
      rows.get(card.id).balance += inv.total;
      if (pay && pay.id !== card.id && (!card.billing_since || inv.due >= card.billing_since)) pay.balance -= inv.total;
    }
  }
  const list = [...rows.values()];
  if (none.income || none.expense) list.push(none);
  return { accounts: list, total: list.reduce((s, r) => s + r.balance, 0) };
}

// ---------------------------------------------------------------- cartões de crédito e faturas
/** Cartão com dia de fechamento e de vencimento cadastrados (os outros funcionam como conta comum). */
export const isCard = (a) => !!a && a.kind === 'credit' && !!a.closing_day && !!a.due_day;

/** Conta que paga as faturas quando o cartão não diz qual: a primeira conta corrente ativa. */
export function defaultPayAccount(data) {
  const live = data.accounts.filter((a) => !a.archived && a.kind !== 'credit');
  return live.find((a) => a.kind === 'checking') ?? live[0] ?? null;
}

/**
 * Fatura em que cai uma compra feita em `date` (k = parcela seguinte; 0 = a primeira).
 * Compra ANTES do dia de fechamento entra na fatura que fecha no mesmo mês; no dia do fechamento
 * ou depois, na do mês seguinte. Vencimento em fim de semana/feriado passa para o próximo dia útil.
 */
export function invoiceOf(card, date, k = 0) {
  const m = date.slice(0, 7);
  const closeMonth = addMonths(m, (date < dateFor(m, card.closing_day) ? 0 : 1) + k);
  const dueMonth = card.due_day > card.closing_day ? closeMonth : addMonths(closeMonth, 1);
  return { key: closeMonth, closing: dateFor(closeMonth, card.closing_day), due: nextBusinessDay(dateFor(dueMonth, card.due_day)) };
}

/** Divide o total em n parcelas inteiras (os centavos que sobram vão na primeira). */
export function splitInstallments(total, n) {
  const base = Math.floor(total / n);
  return Array.from({ length: n }, (_, k) => (k === 0 ? total - base * (n - 1) : base));
}

/** Situação da fatura hoje: aberta (ainda recebe compras), fechada (a pagar) ou paga. */
export const invoiceStatus = (inv, today) => (today < inv.closing ? 'open' : today <= inv.due ? 'closed' : 'paid');

function lastDataMonth(data) {
  let last = localToday().slice(0, 7);
  for (const t of data.transactions ?? []) if (t.date.slice(0, 7) > last) last = t.date.slice(0, 7);
  return addMonths(last, 1);
}

const invoiceCache = new WeakMap();
/**
 * Faturas do cartão em ordem: { key (mês do fechamento), closing, due, total, items }.
 * Compras parceladas viram uma parte em cada fatura; estornos (entradas no cartão) abatem e,
 * se passarem do total, o crédito fica para a fatura seguinte.
 */
export function cardInvoices(data, card) {
  let per = invoiceCache.get(data);
  if (!per) invoiceCache.set(data, (per = new Map()));
  const hit = per.get(card.id);
  if (hit && hit.closing_day === card.closing_day && hit.due_day === card.due_day) return hit.list;
  const byKey = new Map();
  const from = firstMonth(data);
  if (from && isCard(card)) {
    for (const mv of movements(data, `${from}-01`, dateFor(lastDataMonth(data), 31), { transfers: true })) {
      if (mv.accountId !== card.id) continue;
      const n = mv.type === 'expense' ? Math.min(Math.max(Number(mv.installments) || 1, 1), 48) : 1;
      splitInstallments(mv.amount, n).forEach((part, k) => {
        const inv = invoiceOf(card, mv.date, k);
        if (!byKey.has(inv.key)) byKey.set(inv.key, { ...inv, cardId: card.id, total: 0, items: [] });
        const o = byKey.get(inv.key);
        const value = mv.type === 'income' ? -part : part;
        o.total += value;
        o.items.push({ ...mv, value, part: n > 1 ? k + 1 : null, parts: n > 1 ? n : null });
      });
    }
  }
  const list = [...byKey.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
  let carry = 0;
  for (const inv of list) {
    inv.total += carry;
    carry = 0;
    if (inv.total < 0) {
      carry = inv.total;
      inv.total = 0;
    }
  }
  per.set(card.id, { closing_day: card.closing_day, due_day: card.due_day, list });
  return list;
}

// ---------------------------------------------------------------- ciclo do salário
const dayDiff = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);

/** Renda que abre o ciclo: a maior renda fixa mensal ativa (de preferência do morador). */
export function salaryIncome(data, month, residentId = null) {
  const list = data.incomes.filter((i) => i.kind === 'recurring' && incomeActive(i, month));
  const mine = residentId ? list.filter((i) => i.resident_id === residentId) : [];
  return (mine.length ? mine : list).sort((a, b) => Number(b.amount_cents) - Number(a.amount_cents))[0] ?? null;
}

/**
 * Ciclo do salário que contém a data: do dia em que o salário entra até a véspera do próximo.
 * Sem renda fixa, o ciclo é o mês do calendário.
 */
export function cycleFor(data, date, residentId = null) {
  const m = date.slice(0, 7);
  const inc = salaryIncome(data, m, residentId) ?? salaryIncome(data, addMonths(m, -1), residentId);
  if (!inc) return { start: `${m}-01`, end: dateFor(m, 31), next: `${addMonths(m, 1)}-01`, month: m, salary: null };
  let sm = m;
  let start = incomeDate(inc, sm);
  if (start > date) {
    sm = addMonths(m, -1);
    start = incomeDate(inc, sm);
  }
  const next = incomeDate(inc, addMonths(sm, 1));
  return { start, end: addDays(next, -1), next, month: sm, salary: inc };
}

/** Por onde o dinheiro saiu: card (fatura), auto (fixos), pix, debit, cash, boleto, transfer, other. */
export function viaOf(mv, data) {
  if (mv.source === 'invoice') return 'card';
  if (mv.source === 'auto') return 'auto';
  if (mv.paymentMethod) return mv.paymentMethod === 'credit' ? 'card' : mv.paymentMethod;
  const acc = data.accounts.find((a) => a.id === mv.accountId);
  return acc?.kind === 'wallet' ? 'cash' : acc?.kind === 'credit' ? 'card' : 'other';
}

/**
 * Movimentos pelo dia em que o dinheiro sai/entra de verdade, entre duas datas:
 * Pix/débito/dinheiro no próprio dia; compras em cartão com fechamento cadastrado viram a FATURA, no vencimento.
 */
export function cashEvents(data, from, to) {
  const cards = new Map(data.accounts.filter(isCard).map((a) => [a.id, a]));
  const out = [];
  for (const mv of movements(data, from, to)) {
    if (cards.has(mv.accountId)) continue;
    out.push({ ...mv, via: viaOf(mv, data) });
  }
  // Fatura paga adiantada (transferência para o cartão): o dinheiro saiu neste dia; a fatura já vem abatida.
  for (const mv of movements(data, from, to, { transfers: true })) {
    if (isTransfer(mv) && mv.type === 'income' && cards.has(mv.accountId)) {
      out.push({ ...mv, type: 'expense', via: 'card', cardId: mv.accountId, accountId: cards.get(mv.accountId).pay_account_id ?? defaultPayAccount(data)?.id ?? null });
    }
  }
  for (const card of cards.values()) {
    for (const inv of cardInvoices(data, card)) {
      if (inv.due < from || inv.due > to || !inv.total) continue;
      out.push({
        id: `inv:${card.id}:${inv.key}`, source: 'invoice', via: 'card', type: 'expense', date: inv.due,
        description: `Fatura ${card.name}`, amount: inv.total, accountId: card.pay_account_id ?? defaultPayAccount(data)?.id ?? null,
        categoryId: null, residentId: null, cardId: card.id, invoice: inv,
      });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/**
 * Resumo do ciclo do salário que contém `date`: quanto entrou, quanto já saiu (até `today`),
 * quanto ainda vai sair dentro do ciclo (faturas, fixos, lançamentos futuros) e quanto sobra por dia.
 */
export function cycleSummary(data, date, today, residentId = null) {
  const c = cycleFor(data, date, residentId);
  const events = cashEvents(data, c.start, c.end);
  const sum = (l) => l.reduce((s, e) => s + e.amount, 0);
  const ins = events.filter((e) => e.type === 'income');
  const outs = events.filter((e) => e.type === 'expense');
  const done = outs.filter((e) => e.date <= today);
  const pending = outs.filter((e) => e.date > today);
  const income = sum(ins);
  const spent = sum(done);
  const toPay = sum(pending);
  const left = income - spent - toPay;
  const daysLeft = today < c.start ? dayDiff(c.start, c.end) + 1 : today > c.end ? 0 : dayDiff(today, c.end) + 1;
  const byVia = new Map();
  for (const e of outs) byVia.set(e.via, (byVia.get(e.via) ?? 0) + e.amount);
  return {
    ...c, events, incomes: ins, done, pending, income, spent, toPay, left, daysLeft,
    days: dayDiff(c.start, c.end) + 1,
    perDay: daysLeft > 0 ? Math.floor(left / daysLeft) : null,
    byVia: [...byVia].map(([via, amount]) => ({ via, amount })).sort((a, b) => b.amount - a.amount),
  };
}

// ---------------------------------------------------------------- real x a pagar
/** Conta onde existe dinheiro de verdade (tudo menos cartão de crédito). */
const holdsMoney = (a) => !!a && a.kind !== 'credit';

/** Dinheiro que está de fato nas contas numa data: sem dívida de cartão e sem lançamentos "sem conta". */
export function moneyInHand(data, date) {
  const accounts = accountBalances(data, date).accounts.filter((r) => holdsMoney(r.account));
  return { accounts, total: accounts.reduce((s, r) => s + r.balance, 0) };
}

/** Situação REAL: quanto há em cada conta hoje e o que de fato entrou e saiu delas no mês (até hoje). */
export function realPosition(data, month, today) {
  const hand = moneyInHand(data, today);
  const byId = new Map(data.accounts.map((a) => [a.id, a]));
  const last = dateFor(month, 31);
  const to = today < last ? today : last;
  const events = `${month}-01` > to ? [] : cashEvents(data, `${month}-01`, to).filter((e) => holdsMoney(byId.get(e.accountId)));
  const sum = (type) => events.filter((e) => e.type === type).reduce((s, e) => s + e.amount, 0);
  return { ...hand, events: events.reverse(), income: sum('income'), spent: sum('expense') };
}

/**
 * EXPECTATIVA: o que ainda há para pagar e o que está reservado.
 *  - bills: faturas e lançamentos futuros já conhecidos (todos) e fixos automáticos até o fim do mês que vem;
 *  - unassigned: despesas já lançadas sem conta — não dá para saber se foram pagas;
 *  - debts: cartões sem fechamento/vencimento cadastrados (dívida sem data);
 *  - reserved: o que foi guardado em metas de economia.
 */
export function expectedPosition(data, today) {
  const byId = new Map(data.accounts.map((a) => [a.id, a]));
  const horizon = dateFor(addMonths(today.slice(0, 7), 1), 31);
  const future = cashEvents(data, addDays(today, 1), dateFor(addMonths(today.slice(0, 7), 60), 31))
    .filter((e) => (e.source !== 'auto' || e.date <= horizon) && (e.accountId == null || holdsMoney(byId.get(e.accountId))));
  const bills = future.filter((e) => e.type === 'expense');
  const incomes = future.filter((e) => e.type === 'income');
  const from = firstMonth(data);
  const unassigned = from ? movements(data, `${from}-01`, today).filter((m) => m.type === 'expense' && !byId.has(m.accountId)) : [];
  const debts = accountBalances(data, today).accounts.filter((r) => r.account?.kind === 'credit' && !isCard(r.account) && r.balance < 0)
    .map((r) => ({ account: r.account, amount: -r.balance }));
  const live = new Set((data.savingsGoals ?? []).filter((g) => !g.archived).map((g) => g.id));
  const reserved = Math.max((data.deposits ?? []).filter((d) => live.has(d.goal_id)).reduce((s, d) => s + Number(d.amount_cents), 0), 0);
  const sum = (l) => l.reduce((s, e) => s + e.amount, 0);
  const toPay = sum(bills) + sum(debts);
  const toConfirm = sum(unassigned);
  // Faturas futuras zeradas por pagamento adiantado (o crédito cobriu tudo): só para explicar por que não aparecem.
  const covered = data.accounts.filter(isCard).flatMap((c) => cardInvoices(data, c).filter((i) => i.due > today && !i.total && i.items.some((x) => x.value > 0))
    .map((i) => ({ due: i.due, card: c })));
  return { horizon, bills, incomes, unassigned, debts, covered, reserved, toPay, toConfirm, toReceive: sum(incomes), left: moneyInHand(data, today).total - toPay - toConfirm - reserved };
}

/** Mesmo dia, n meses depois (31/12 + 2 meses = 28/02). */
export const sameDayIn = (date, n) => dateFor(addMonths(date.slice(0, 7), n), Number(date.slice(8)));

/**
 * Ritmo do dia a dia: média diária do que saiu das contas e das compras à vista no cartão nos últimos 90 dias
 * (ou desde o primeiro lançamento). Fora: parcelas, faturas e fixos (já entram pela data) e transferências. null = menos de 14 dias.
 */
export function dailyPace(data, today) {
  const byId = new Map(data.accounts.map((a) => [a.id, a]));
  const list = movements(data, addDays(today, -89), today, { automatic: false }).filter((m) => m.type === 'expense' && byId.has(m.accountId) && (m.installments ?? 1) <= 1);
  if (!list.length) return null;
  const days = dayDiff(list[0].date, today) + 1;
  if (days < 14) return null;
  return { days, perDay: Math.round(list.reduce((s, m) => s + m.amount, 0) / days) };
}

/** Fluxo já conhecido depois de hoje até uma data: rendas, faturas, fixos e lançamentos futuros. */
function knownFlow(data, today, to) {
  const byId = new Map(data.accounts.map((a) => [a.id, a]));
  return cashEvents(data, addDays(today, 1), to).filter((e) => e.accountId == null || holdsMoney(byId.get(e.accountId)));
}

/**
 * Projeção do saldo, dia a dia. `known` = só o que está cadastrado; `likely` = também desconta o ritmo do dia a dia.
 * Lançamentos sem conta (a confirmar) não entram.
 */
export function balanceForecast(data, today, to) {
  const pace = dailyPace(data, today);
  const start = moneyInHand(data, today).total;
  const flow = knownFlow(data, today, to);
  const series = [{ date: today, known: start, likely: start }];
  let known = start;
  let i = 0;
  for (let n = 1, date = addDays(today, 1); date <= to; n++, date = addDays(date, 1)) {
    while (i < flow.length && flow[i].date <= date) known += signed(flow[i++]);
    series.push({ date, known, likely: known - (pace ? pace.perDay * n : 0) });
  }
  const lowest = series.slice(1).reduce((a, p) => (!a || p.likely < a.likely ? p : a), null);
  return { start, pace, series, flow, lowest, at: (date) => series.find((p) => p.date === date) ?? null };
}

/**
 * Gasto acumulado dia a dia no mês (o que saiu das contas), para comparar com o mês anterior.
 * Mês corrente vai até hoje; meses fechados, até o último dia. Índice 0 = dia 1.
 */
export function spendingCurve(data, month, today) {
  const { events } = realPosition(data, month, today);
  const last = today.startsWith(month) ? Number(today.slice(8)) : month > today.slice(0, 7) ? 0 : daysInMonth(month);
  const days = Array(last).fill(0);
  for (const e of events) if (e.type === 'expense') days[Number(e.date.slice(8)) - 1] += e.amount;
  let acc = 0;
  return days.map((v) => (acc += v));
}

/** Gastos e entradas projetados para os próximos n meses inteiros. */
export function monthlyForecast(data, today, n = 6) {
  const first = addMonths(today.slice(0, 7), 1);
  const f = balanceForecast(data, today, dateFor(addMonths(first, n - 1), 31));
  return Array.from({ length: n }, (_, k) => {
    const month = addMonths(first, k);
    const of = (type) => f.flow.filter((e) => e.type === type && e.date.startsWith(month)).reduce((s, e) => s + e.amount, 0);
    const known = of('expense');
    const everyday = f.pace ? f.pace.perDay * daysInMonth(month) : 0;
    return { month, income: of('income'), known, everyday, total: known + everyday, balance: f.at(dateFor(month, 31)).likely };
  });
}

/** Limite de uma categoria no mês: o do mês, senão o padrão (month = null). */
export function budgetFor(budgets, categoryId, month) {
  return budgets.find((b) => b.category_id === categoryId && b.month === month)
    ?? budgets.find((b) => b.category_id === categoryId && !b.month) ?? null;
}

/** Planejado x realizado por categoria de despesa (a mãe soma as subcategorias). */
export function budgetStatus(data, month) {
  const realized = new Map();
  for (const mv of movements(data, `${month}-01`, dateFor(month, 31))) {
    if (mv.type !== 'expense') continue;
    const top = topCategory(data.categories, mv.categoryId);
    const key = top?.id ?? null;
    realized.set(key, (realized.get(key) ?? 0) + mv.amount);
  }
  const rows = data.categories.filter((c) => (c.type ?? 'expense') === 'expense' && !c.parent_id).map((c) => {
    const b = budgetFor(data.budgets ?? [], c.id, month);
    const planned = b ? Number(b.amount_cents) : 0;
    const spent = realized.get(c.id) ?? 0;
    const ratio = planned ? spent / planned : null;
    return {
      category: c, planned, spent, remaining: planned - spent, ratio,
      budget: b, specific: !!b?.month,
      status: !planned ? 'none' : ratio > 1 ? 'over' : ratio >= 0.8 ? 'warn' : 'ok',
    };
  });
  const withBudget = rows.filter((r) => r.planned);
  return {
    rows,
    planned: withBudget.reduce((s, r) => s + r.planned, 0),
    spent: withBudget.reduce((s, r) => s + r.spent, 0),
    unbudgeted: rows.filter((r) => !r.planned).reduce((s, r) => s + r.spent, 0) + (realized.get(null) ?? 0),
  };
}

const monthsBetween = (fromDate, toDate) => {
  const a = new Date(`${fromDate}T12:00:00Z`);
  const b = new Date(`${toDate}T12:00:00Z`);
  return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth()) + (b.getUTCDate() >= a.getUTCDate() ? 0 : -1);
};

/** Progresso de uma meta de economia. */
export function goalProgress(goal, deposits, today) {
  const mine = deposits.filter((d) => d.goal_id === goal.id);
  const saved = mine.reduce((s, d) => s + Number(d.amount_cents), 0);
  const target = Number(goal.target_cents);
  const remaining = Math.max(target - saved, 0);
  const ratio = target ? Math.min(Math.max(saved / target, 0), 1) : 0;
  let monthsLeft = null;
  let monthly = null;
  let status = saved >= target ? 'done' : 'active';
  if (goal.target_date && status !== 'done') {
    if (goal.target_date < today) status = 'late';
    else {
      monthsLeft = Math.max(monthsBetween(today, goal.target_date), 0) + 1;
      monthly = Math.ceil(remaining / monthsLeft);
    }
  }
  return { saved, target, remaining, ratio, monthsLeft, monthly, status, deposits: mine.sort((a, b) => (a.date < b.date ? 1 : -1)) };
}

/** Totais por dia do mês (para o calendário). */
export function calendarMonth(data, month) {
  const days = new Map();
  for (const mv of movements(data, `${month}-01`, dateFor(month, 31))) {
    if (!days.has(mv.date)) days.set(mv.date, { date: mv.date, income: 0, expense: 0, items: [] });
    const d = days.get(mv.date);
    d.items.push(mv);
    if (mv.type === 'income') d.income += mv.amount;
    else d.expense += mv.amount;
  }
  return days;
}

/** Categorias organizadas: mães em ordem alfabética, cada uma com as filhas. */
export function categoryTree(categories, type) {
  const mine = categories.filter((c) => (c.type ?? 'expense') === type);
  const byName = (a, b) => a.name.localeCompare(b.name, 'pt-BR');
  return mine.filter((c) => !c.parent_id).sort(byName).map((c) => ({ ...c, children: mine.filter((x) => x.parent_id === c.id).sort(byName) }));
}

/** Nível de permissão (0, 1, 2) de um morador num módulo — espelha public.perm() do banco. */
export const PERM_DEFAULTS = {
  painel: 1, lancamentos: 2, contas: 1, recorrentes: 2, categorias: 2, orcamento: 1, metas: 2, relatorios: 1, calendario: 1, ia: 1, compras: 2,
};
export function permOf(resident, module) {
  if (!resident) return 0;
  if (resident.role === 'admin') return 2;
  const v = resident.permissions?.[module];
  return v === 0 || v === 1 || v === 2 ? v : PERM_DEFAULTS[module] ?? 0;
}

const money = (c) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Resumo em texto enviado à IA (sem e-mails ou dados de login). */
export function buildContext(houseName, s, fmt = money) {
  const L = [];
  L.push(`Espaço: ${houseName} | Mês: ${s.month}`);
  L.push(`RECEITAS DO MÊS: ${fmt(s.totals.income)} (fixas ${fmt(s.totals.income - s.totals.incomeLaunched)} + lançadas ${fmt(s.totals.incomeLaunched)})`);
  L.push(`DESPESAS DO MÊS: ${fmt(s.totals.expenses)} (lançadas ${fmt(s.totals.expensesLaunched)} + automáticas ${fmt(s.totals.automatic)})`);
  L.push(`SALDO DO MÊS: ${fmt(s.totals.balance)}`, '', 'Pessoas:');
  for (const r of s.residents) {
    L.push(`- ${r.name}: receita ${fmt(r.income)}, gastos individuais ${fmt(r.spent)}`);
    for (const g of r.goals) L.push(`    objetivo "${g.name}": ${pct(g.percentBp)} = ${fmt(g.target)}`);
  }
  L.push('', 'Despesas por categoria:');
  for (const c of s.expensesByCategory) L.push(`- ${c.category}: ${fmt(c.amount)}`);
  L.push('', 'Despesas automáticas:');
  for (const a of s.automatic) L.push(`- ${a.description} (${a.category}, ${a.resident}): ${fmt(a.amount)} — ${a.detail}`);
  L.push('', 'Receitas lançadas:');
  for (const e of s.incomeTx.slice(0, 50)) L.push(`- ${e.date} ${e.description} (${e.category}, ${e.resident}): ${fmt(e.amount)}`);
  L.push('', 'Despesas lançadas (até 150 mais recentes):');
  for (const e of s.expenses.slice(0, 150)) L.push(`- ${e.date} ${e.description} (${e.category}, ${e.resident}): ${fmt(e.amount)}`);
  return L.join('\n');
}
