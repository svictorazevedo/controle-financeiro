// Painel: visão consolidada para decidir num olhar. Nada de listas dia a dia aqui: cada quadro
// tem "Ver detalhes", que abre a tela de detalhamento (detail.js).
import { state, page, card, perm } from '../ctx.js';
import { realPosition, expectedPosition, balanceForecast, monthlyForecast, budgetStatus, goalProgress, calendarMonth, localToday, addDays, addMonths, sameDayIn } from '../finance.js';
import { trendChart, donut, progress, forecastChart } from '../charts.js';
import { h, brl, monthLabel, dateShort, pctText } from '../ui.js';
import { icon } from '../icons.js';
import { byCategory } from './detail.js';

export function miniCalendar(data, month, { onPick, selected = null } = {}) {
  const days = calendarMonth(data, month);
  const today = localToday();
  const [y, m] = month.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const total = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const grid = h('div', { class: 'mini-cal', role: 'grid', 'aria-label': `Calendário de ${monthLabel(month)}` },
    ...['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((d) => h('span', { class: 'mc-dow', 'aria-hidden': 'true' }, d)));
  for (let i = 0; i < first; i++) grid.append(h('span', { class: 'mc-day empty' }));
  for (let d = 1; d <= total; d++) {
    const date = `${month}-${String(d).padStart(2, '0')}`;
    const info = days.get(date);
    const label = info ? `${d}: entradas ${brl(info.income)}, saídas ${brl(info.expense)}` : String(d);
    grid.append(h('button', {
      type: 'button', class: `mc-day${date === today ? ' today' : ''}${date === selected ? ' sel' : ''}${info ? ' has' : ''}`,
      'aria-label': label, title: label, onclick: () => onPick?.(date),
    }, h('span', {}, d), info ? h('span', { class: 'dots' },
      info.income ? h('i', { class: 'dot in' }) : null, info.expense ? h('i', { class: 'dot out' }) : null) : null));
  }
  return grid;
}

const tone = (v) => (v < 0 ? 'neg' : '');
const more = (view, label = 'Ver detalhes') => h('a', { class: 'more-link', href: `#/detalhe?v=${view}` }, label, icon('right', 16));
const metric = (label, value, sub, view, cls = '') => h('section', { class: 'card metric w3' },
  h('span', { class: 'metric-label' }, label), h('strong', { class: `metric-value num ${cls}` }, value), h('span', { class: 'metric-sub' }, sub), more(view));

/** Pendências que pedem uma decisão (some quando não há nenhuma). */
function todoCard(x, f, today) {
  const items = [];
  const add = (cls, ic, text, href) => items.push(h('li', { class: cls }, h('a', { href }, icon(ic, 20), h('span', {}, text), icon('right', 16))));
  if (f.lowest && f.lowest.likely < 0) add('bad', 'alert', `No ritmo atual, o saldo fica negativo a partir de ${dateShort(f.series.find((p) => p.likely < 0).date)}`, '#/detalhe?v=projecao');
  else if (f.pace && f.lowest && f.lowest.likely < f.pace.perDay * 7) add('', 'alert', `Saldo apertado: no ritmo atual, chega a ${brl(f.lowest.likely)} em ${dateShort(f.lowest.date)}`, '#/detalhe?v=projecao');
  const soon = x.bills.filter((b) => b.date <= addDays(today, 15));
  if (soon.length) add('', 'clock', `${soon.length} conta(s) vencem nos próximos 15 dias: ${brl(soon.reduce((s, b) => s + b.amount, 0))}`, '#/detalhe?v=apagar');
  if (x.unassigned.length) add('', 'alert', `${x.unassigned.length} lançamento(s) sem conta: confirme se já pagou (${brl(x.toConfirm)})`, '#/detalhe?v=confirmar');
  if (x.debts.length) add('', 'card', 'Cartão sem vencimento cadastrado', '#/contas');
  const over = budgetStatus(state.d, state.month).rows.filter((r) => r.status === 'over');
  if (over.length) add('', 'pie', `Orçamento estourado em ${over.map((r) => r.category.name).join(', ')}`, '#/orcamento');
  return items.length ? card('Precisa da sua atenção', { cls: 'w12' }, h('ul', { class: 'todo' }, ...items)) : null;
}

function forecastCard(f, today) {
  const points = [['Em 15 dias', addDays(today, 15), '15 dias'], ['Em 1 mês', sameDayIn(today, 1), '1 mês'], ['Em 3 meses', sameDayIn(today, 3), '3 meses']];
  const tile = (label, value, small) => h('div', {}, h('span', {}, label), h('strong', { class: `num ${tone(value)}` }, brl(value)), h('small', {}, small));
  return card('Quanto vou ter', { cls: 'w7', sub: f.pace ? 'Saldo previsto se você continuar gastando no ritmo atual' : 'Saldo previsto com o que está cadastrado' },
    h('div', { class: 'fc-tiles' }, tile('Hoje', f.start, 'nas contas'),
      ...points.map(([label, date]) => tile(label, f.at(date).likely, dateShort(date)))),
    forecastChart(f.series, { marks: [{ date: today, label: 'Hoje' }, ...points.map(([, date, label]) => ({ date, label }))] }),
    h('p', { class: 'metric-sub' }, f.lowest ? `Menor saldo do período: ${brl(f.lowest.likely)} em ${dateShort(f.lowest.date)}. ` : '',
      f.pace ? 'Linha tracejada: só o que está cadastrado, sem os gastos do dia a dia.' : ''),
    more('projecao', 'Ver como foi calculado'));
}

function monthsCard(months, pace) {
  const max = Math.max(...months.map((m) => m.total), 1);
  return card('Gastos projetados', { cls: 'w5', sub: `Próximos ${months.length} meses: ${brl(months.reduce((s, m) => s + m.total, 0))} no total` },
    h('ul', { class: 'fm' }, ...months.map((m) => h('li', {}, h('span', {}, `${monthLabel(m.month, true)}/${m.month.slice(2, 4)}`),
      h('span', { class: 'bar', title: `Já cadastrado ${brl(m.known)} · dia a dia ${brl(m.everyday)}` }, h('i', { style: { width: `${(m.known / max) * 100}%` } }), h('i', { style: { width: `${(m.everyday / max) * 100}%` } })),
      h('span', { class: 'num' }, brl(m.total))))),
    pace ? h('div', { class: 'legend small' }, h('span', {}, h('i', { class: 'lg-known' }), 'Já cadastrado'), h('span', {}, h('i', { class: 'lg-day' }), 'Estimativa do dia a dia')) : null,
    more('projecao'));
}

export async function renderDashboard() {
  const d = state.d;
  const month = state.month;
  const today = localToday();
  const m = monthLabel(month, true);
  const real = realPosition(d, month, today);
  const x = expectedPosition(d, today);
  const f = balanceForecast(d, today, sameDayIn(today, 3));
  const months = monthlyForecast(d, today, 6);
  const next = x.bills[0];
  const history = Array.from({ length: 6 }, (_, k) => {
    const mm = addMonths(month, k - 5);
    const r = realPosition(d, mm, today);
    return { month: mm, income: r.income, expenses: r.spent };
  });
  const cats = byCategory(real.events.filter((e) => e.type === 'expense'));

  const budget = budgetStatus(d, month);
  const budgetCard = budget.planned && perm('orcamento') ? card('Orçamento do mês', { sub: `${brl(budget.spent)} de ${brl(budget.planned)}` },
    progress(budget.spent / budget.planned, budget.spent > budget.planned ? 'over' : 'ok'),
    h('a', { class: 'more-link', href: '#/orcamento' }, 'Ver detalhes', icon('right', 16))) : null;
  const goals = (d.savingsGoals ?? []).filter((g) => !g.archived).map((g) => ({ g, p: goalProgress(g, d.deposits ?? [], today) })).filter((g) => g.p.status !== 'done').slice(0, 3);
  const goalsCard = goals.length && perm('metas') ? card('Metas', {}, h('ul', { class: 'goal-list' }, ...goals.map(({ g, p }) => h('li', {},
    h('div', { class: 'bl-top' }, h('strong', {}, g.name), h('span', { class: 'num' }, pctText(p.ratio))), progress(p.ratio, p.status === 'late' ? 'over' : 'ok', g.color)))),
  h('a', { class: 'more-link', href: '#/metas' }, 'Ver detalhes', icon('right', 16))) : null;

  page('Painel', { subtitle: `Sua situação financeira em ${monthLabel(month)}` },
    h('div', { class: 'dash2' }, ...[
      metric('Tenho hoje', brl(real.total), `em ${real.accounts.filter((r) => !r.account.archived).length} contas`, 'saldo', tone(real.total)),
      metric(`Já paguei em ${m}`, brl(real.spent), 'total que saiu das contas', 'gastos'),
      metric(`Recebi em ${m}`, brl(real.income), real.income >= real.spent ? `${brl(real.income - real.spent)} a mais do que saiu` : `${brl(real.spent - real.income)} a menos do que saiu`, 'receitas'),
      metric('Falta pagar', brl(x.toPay), next ? `próxima: ${dateShort(next.date)}, ${brl(next.amount)}` : 'nenhuma conta cadastrada', 'apagar'),
      todoCard(x, f, today),
      forecastCard(f, today),
      monthsCard(months, f.pace),
      card('Recebido x pago', { cls: 'w7', sub: 'Últimos 6 meses' }, trendChart(history, { current: month }), more('receitas')),
      card('Para onde foi o dinheiro', { cls: 'w5', sub: `Pago em ${monthLabel(month)}` },
        cats.length ? donut(cats, { total: 'Pago', max: 5 }) : h('p', { class: 'muted small' }, 'Nenhum gasto pago neste mês.'), more('gastos')),
      budgetCard, goalsCard,
    ].filter(Boolean)));
}
