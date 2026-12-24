// Detalhamento do Painel (#/detalhe?v=...): saldo, gastos, receitas, a pagar, projeção e a confirmar.
import { state, page, card, accountName, routeParams } from '../ctx.js';
import { realPosition, expectedPosition, balanceForecast, monthlyForecast, localToday, sameDayIn, topCategory, addMonths } from '../finance.js';
import { progress, trendChart } from '../charts.js';
import { h, brl, dateShort, dayLabel, monthLabel, pctText } from '../ui.js';
import { icon, ACCOUNT_ICONS } from '../icons.js';
import { openTxDialog, canChangeTx } from './tx.js';
import { cycleCard } from './cycle.js';

const sum = (l) => l.reduce((s, e) => s + e.amount, 0);
const isCardPayment = (e) => e.via === 'card';

/** Soma por categoria principal; pagamento de fatura vira "Fatura do cartão". */
export function byCategory(events) {
  const map = new Map();
  for (const e of events) {
    const top = isCardPayment(e) ? null : topCategory(state.d.categories, e.categoryId);
    const name = isCardPayment(e) ? 'Fatura do cartão' : top?.name ?? 'Sem categoria';
    if (!map.has(name)) map.set(name, { category: name, color: top?.color ?? null, amount: 0 });
    map.get(name).amount += e.amount;
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount);
}

function row(e, meta, { future = false } = {}) {
  const isIn = e.type === 'income';
  const tx = e.source === 'tx' ? state.d.transactions.find((t) => t.id === e.id) : null;
  const inner = [
    h('span', { class: `mv-ico ${isIn ? 'in' : 'out'}` }, icon(e.via === 'card' ? 'card' : isIn ? 'arrow_in' : 'arrow_out', 16)),
    h('span', { class: 'mv-main' }, h('span', { class: 'mv-desc' }, h('span', { class: 'ell' }, e.description)), h('span', { class: 'mv-meta' }, meta)),
    h('span', { class: `mv-val num ${future ? '' : isIn ? 'pos' : 'neg'}` }, future && !isIn ? brl(e.amount) : `${isIn ? '+' : '−'} ${brl(e.amount)}`)];
  return tx && canChangeTx(tx)
    ? h('li', {}, h('button', { type: 'button', class: 'mv tap', title: 'Editar', onclick: () => openTxDialog(tx) }, ...inner))
    : h('li', { class: 'mv' }, ...inner);
}
const none = (text) => h('p', { class: 'muted small' }, text);
const catName = (e) => (isCardPayment(e) ? 'Fatura do cartão' : topCategory(state.d.categories, e.categoryId)?.name ?? 'Sem categoria');

function byDay(events) {
  const days = new Map();
  for (const e of events) {
    if (!days.has(e.date)) days.set(e.date, []);
    days.get(e.date).push(e);
  }
  return [...days].flatMap(([date, items]) => [h('div', { class: 'dt-day' }, h('span', {}, dayLabel(date)), h('span', { class: 'num' }, brl(sum(items)))),
    h('ul', { class: 'mv-list' }, ...items.map((e) => row(e, `${catName(e)} · ${accountName(e.accountId)}`)))]);
}

function flowView(type) {
  const events = realPosition(state.d, state.month, localToday()).events.filter((e) => e.type === type);
  const total = sum(events);
  const out = type === 'expense';
  return [
    card(`${out ? 'Despesas' : 'Receitas'} em ${monthLabel(state.month)}: ${brl(total)}`, { sub: 'Por categoria' },
      events.length ? h('ul', { class: 'budget-list' }, ...byCategory(events).map((c) => h('li', {},
        h('div', { class: 'bl-top' }, h('span', {}, c.category), h('span', { class: 'num' }, `${brl(c.amount)} · ${pctText(c.amount / total)}`)), progress(c.amount / total, 'ok', c.color)))) : none('Nada neste mês.')),
    out ? cycleCard() : null,
    card('Receitas x despesas', { sub: 'Últimos 6 meses' }, trendChart(Array.from({ length: 6 }, (_, k) => {
      const month = addMonths(state.month, k - 5);
      const r = realPosition(state.d, month, localToday());
      return { month, income: r.income, expenses: r.spent };
    }), { current: state.month })),
    events.length ? card('Dia a dia', { sub: `${events.length} lançamento(s). Toque para editar.` }, ...byDay(events)) : null,
  ];
}

function balanceView() {
  const r = realPosition(state.d, state.month, localToday());
  return [card(`Nas contas hoje: ${brl(r.total)}`, { sub: 'Sem dívida de cartão e sem lançamentos a confirmar', actions: h('a', { class: 'link', href: '#/contas' }, 'Gerenciar contas') },
    h('ul', { class: 'acc-list' }, ...r.accounts.filter((x) => !x.account.archived || x.balance).map((x) => h('li', {},
      h('span', { class: 'acc-ico', style: { '--c': x.account.color || 'var(--muted-mark)' } }, icon(ACCOUNT_ICONS[x.account.kind] ?? 'coins', 16)),
      h('a', { class: 'acc-name', href: `#/relatorios?r=extrato&conta=${x.account.id}` }, x.account.name),
      h('span', { class: `num ${x.balance < 0 ? 'neg' : ''}` }, brl(x.balance))))),
    h('p', { class: 'hint' }, 'Toque no nome da conta para ver o extrato.'))];
}

/** Compras e parcelas dentro da fatura. */
function invoiceParts(e) {
  const items = e.source === 'invoice' ? e.invoice.items.filter((i) => i.value > 0) : [];
  if (!items.length) return null;
  const diff = items.reduce((s, i) => s + i.value, 0) - e.amount;
  return h('details', { class: 'pos-more' }, h('summary', {}, `O que tem nesta fatura (${items.length})`),
    h('ul', { class: 'pos-parts' }, ...items.map((i) => h('li', {}, h('span', {}, i.description, i.parts ? ` · parcela ${i.part} de ${i.parts}` : ''), h('span', { class: 'num' }, brl(i.value)))),
      diff > 0 ? h('li', {}, h('span', {}, 'Já pago adiantado'), h('span', { class: 'num' }, `− ${brl(diff)}`)) : null));
}

function payView() {
  const x = expectedPosition(state.d, localToday());
  const months = new Map();
  for (const b of x.bills) {
    const m = b.date.slice(0, 7);
    if (!months.has(m)) months.set(m, []);
    months.get(m).push(b);
  }
  return [card(`Falta pagar: ${brl(x.toPay)}`, { sub: `Faturas e contas futuras já cadastradas (fixos até ${dateShort(x.horizon)})` },
    months.size || x.debts.length ? null : none('Nenhuma conta a pagar cadastrada.'),
    ...[...months].map(([m, items]) => h('section', {}, h('h3', { class: 'col-title' }, h('span', {}, monthLabel(m)), h('span', { class: 'num' }, brl(sum(items)))),
      ...items.flatMap((e) => [h('ul', { class: 'mv-list' }, row(e, `Vence ${dateShort(e.date)}`, { future: true })), invoiceParts(e)]))),
    ...x.debts.map((d) => h('p', {}, `${d.account.name}: ${brl(d.amount)} sem vencimento cadastrado.`)),
    x.covered.length ? h('p', { class: 'hint' }, `Faturas já cobertas por pagamento adiantado: ${x.covered.map((c) => dateShort(c.due)).join(', ')}.`) : null,
    x.reserved ? h('p', { class: 'hint' }, `Guardado em metas: ${brl(x.reserved)}`) : null)];
}

function forecastView() {
  const today = localToday();
  const f = balanceForecast(state.d, today, sameDayIn(today, 3));
  const months = monthlyForecast(state.d, today, 6);
  return [
    card('Como a projeção é calculada', {}, h('p', {}, `Parte dos ${brl(f.start)} que estão nas contas hoje, soma as receitas cadastradas e desconta as faturas, as contas fixas e os lançamentos futuros.`),
      f.pace ? h('p', {}, `Também desconta ${brl(f.pace.perDay)} por dia, a média do que saiu das contas e das compras à vista no cartão nos últimos ${f.pace.days} dias. Um gasto grande que não se repete aumenta essa média.`)
        : h('p', {}, 'Com pelo menos 14 dias de lançamentos, também passa a descontar a sua média de gastos por dia.')),
    card('Mês a mês', { cls: 'dt-table' }, h('div', { class: 'table-wrap' }, h('table', { class: 'data' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Mês'), ...['Receitas', 'Já cadastrado', 'Dia a dia', 'Total a gastar', 'Saldo no fim'].map((t) => h('th', { class: 'num' }, t)))),
      h('tbody', {}, ...months.map((m) => h('tr', {}, h('td', { class: 'nowrap' }, monthLabel(m.month)), ...[m.income, m.known, m.everyday, m.total].map((v) => h('td', { class: 'num nowrap' }, brl(v))),
        h('td', { class: `num nowrap ${m.balance < 0 ? 'neg' : ''}` }, brl(m.balance)))))))),
    card('O que já está cadastrado nos próximos 3 meses', {}, f.flow.length ? h('ul', { class: 'mv-list' }, ...f.flow.map((e) => row(e, dateShort(e.date), { future: true }))) : none('Nada cadastrado.')),
  ];
}

function confirmView() {
  const x = expectedPosition(state.d, localToday());
  return [card(x.unassigned.length ? `A confirmar: ${brl(x.toConfirm)}` : 'Nada a confirmar', {},
    x.unassigned.length ? h('p', { class: 'hint' }, 'Foram lançados sem dizer de qual conta o dinheiro saiu. Toque em cada um: se já pagou, escolha a conta; se era só estimativa, exclua.') : none('Todos os lançamentos têm conta.'),
    h('ul', { class: 'mv-list' }, ...[...x.unassigned].reverse().map((e) => row(e, `Lançado em ${dateShort(e.date)}`, { future: true }))))];
}

const VIEWS = [
  ['saldo', 'Saldo', balanceView], ['gastos', 'Despesas', () => flowView('expense')], ['receitas', 'Receitas', () => flowView('income')],
  ['apagar', 'A pagar', payView], ['projecao', 'Projeção', forecastView], ['confirmar', 'A confirmar', confirmView],
];

export async function renderDetail() {
  const v = VIEWS.find((x) => x[0] === routeParams().get('v')) ?? VIEWS[0];
  page('Detalhamento', { actions: [h('a', { class: 'btn ghost compact', href: '#/painel' }, icon('left', 18), h('span', {}, 'Início'))] },
    h('nav', { class: 'dt-tabs', 'aria-label': 'Detalhamento' }, ...VIEWS.map(([key, label]) => h('a', { href: `#/detalhe?v=${key}`, 'aria-current': key === v[0] ? 'page' : null }, label))),
    h('div', { class: 'grid dt' }, ...v[2]().filter(Boolean)));
  document.querySelector('.dt-tabs [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
}
