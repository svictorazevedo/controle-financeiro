// Painel: uma resposta por bloco, na ordem em que a pessoa pergunta. Quanto tenho e quanto vou ter;
// como está o mês; o que vem para pagar; quanto vou gastar; para onde vai. O detalhe fica em detail.js.
import { state, page, perm } from '../ctx.js';
import { realPosition, expectedPosition, balanceForecast, monthlyForecast, spendingCurve, budgetStatus, goalProgress, calendarMonth, localToday, addDays, addMonths, sameDayIn } from '../finance.js';
import { progress, sparkArea } from '../charts.js';
import { h, brl, brlCompact, monthLabel, dateShort, pctText, isMobile } from '../ui.js';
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
    const label = info ? `${d}: receitas ${brl(info.income)}, despesas ${brl(info.expense)}` : String(d);
    grid.append(h('button', {
      type: 'button', class: `mc-day${date === today ? ' today' : ''}${date === selected ? ' sel' : ''}${info ? ' has' : ''}`,
      'aria-label': label, title: label, onclick: () => onPick?.(date),
    }, h('span', {}, d), info ? h('span', { class: 'dots' },
      info.income ? h('i', { class: 'dot in' }) : null, info.expense ? h('i', { class: 'dot out' }) : null) : null));
  }
  return grid;
}

const PALETTE = ['#5b8def', '#9a7bea', '#3fb6c6', '#d9a441'];   // sem verde nem coral: esses já significam entrou e saiu
let range = 1;   // horizonte escolhido no saldo previsto (0 = 15 dias, 1 = 1 mês, 2 = 3 meses)

/** Valor com os centavos menores: o olho lê primeiro o que importa. */
export function amount(cents, cls = '') {
  const [int, dec] = brl(cents).split(',');
  return h('span', { class: `amt num ${cls}` }, int, dec ? h('small', {}, `,${dec}`) : null);
}
export const block = (cls, title, href, ...body) => h('section', { class: `hm-card ${cls}` },
  h('header', {}, h('h2', {}, title), href ? h('a', { href, 'aria-label': `Detalhes: ${title}` }, 'Detalhes', icon('right', 16)) : null), ...body);
const to = (v) => `#/detalhe?v=${v}`;

/** Saldo de hoje + saldo previsto, com a linha mudando conforme o prazo escolhido. */
function hero(real, f, today) {
  const points = [['15 dias', addDays(today, 15)], ['1 mês', sameDayIn(today, 1)], ['3 meses', sameDayIn(today, 3)]];
  const chart = h('div', { class: 'hm-chart' });
  const note = h('p', { class: 'hm-note' });
  const chips = points.map(([label, date], i) => h('button', { type: 'button', onclick: () => { range = i; paint(); } },
    h('span', {}, `Em ${label}`), h('strong', { class: `num ${f.at(date).likely < 0 ? 'bad' : ''}` }, brl(f.at(date).likely))));
  function paint() {
    chips.forEach((c, i) => c.setAttribute('aria-pressed', String(i === range)));
    const end = f.series.findIndex((p) => p.date === points[range][1]);
    const part = f.series.slice(0, end + 1);
    const low = part.slice(1).reduce((a, p) => (p.likely < a.likely ? p : a));
    chart.replaceChildren(sparkArea({
      width: isMobile() ? 340 : 720, height: isMobile() ? 130 : 170, label: `Saldo previsto até ${dateShort(points[range][1])}`,
      lines: [{ values: part.map((p) => p.likely), area: true }], labels: ['Hoje', dateShort(points[range][1])],
      marks: [{ i: 0, v: part[0].likely }, { i: end, v: part[end].likely, on: true }],
      tip: (i) => ({ title: dateShort(part[i].date), lines: [`Saldo previsto: ${brl(part[i].likely)}`] }),
    }));
    note.textContent = `${low.likely < 0 ? 'Fica negativo: ' : 'Menor saldo: '}${brl(low.likely)} em ${dateShort(low.date)}${f.pace ? `, gastando ${brl(f.pace.perDay)} por dia` : ''}.`;
  }
  paint();
  return h('section', { class: 'hm-hero' },
    h('header', {}, h('h2', {}, 'Saldo nas contas'), h('a', { href: to('saldo') }, `${real.accounts.filter((r) => !r.account.archived && r.balance).length} contas`, icon('right', 16))),
    h('div', { class: 'hm-balance' }, amount(real.total)),
    h('div', { class: 'hm-ranges', role: 'group', 'aria-label': 'Saldo previsto' }, ...chips), chart,
    h('footer', {}, note, h('a', { href: to('projecao') }, 'Como é calculado')));
}

/** Uma linha por pendência, só quando existe. */
function alerts(x, f, today) {
  const out = [];
  const add = (bad, title, text, href) => out.push(h('a', { class: `hm-alert${bad ? ' bad' : ''}`, href }, icon('alert', 20), h('span', {}, h('strong', {}, title), text), icon('right', 16)));
  const neg = f.series.find((p) => p.likely < 0);
  if (neg) add(true, 'Saldo pode ficar negativo', `A partir de ${dateShort(neg.date)}, no ritmo atual`, to('projecao'));
  else if (f.pace && f.lowest && f.lowest.likely < f.pace.perDay * 7) add(false, `Saldo aperta em ${dateShort(f.lowest.date)}`, `Previsão de ${brl(f.lowest.likely)} no ritmo atual`, to('projecao'));
  const soon = x.bills.filter((b) => b.date <= addDays(today, 15));
  if (soon.length) add(false, `${soon.length} conta(s) a vencer em 15 dias`, brl(soon.reduce((s, b) => s + b.amount, 0)), to('apagar'));
  if (x.unassigned.length) add(false, `${x.unassigned.length} despesas para confirmar`, `${brl(x.toConfirm)} sem conta definida`, to('confirmar'));
  const over = budgetStatus(state.d, state.month).rows.filter((r) => r.status === 'over');
  if (over.length) add(true, 'Passou do limite', over.map((r) => r.category.name).join(', '), '#/orcamento');
  return out.length ? h('div', { class: 'hm-alerts' }, ...out) : null;
}

function monthCard(real) {
  const net = real.income - real.spent;
  const max = Math.max(real.income, real.spent, 1);
  const bar = (label, v, cls, href) => h('a', { class: 'hm-flow', href }, h('span', {}, label), amount(v), h('i', {}, h('b', { class: cls, style: { width: `${(v / max) * 100}%` } })));
  return block('', `Resultado de ${monthLabel(state.month, true)}`, null,
    h('div', { class: 'hm-big' }, amount(net, net < 0 ? 'neg' : 'pos')),
    h('p', { class: 'hm-sub' }, net < 0 ? 'Saiu mais do que entrou' : real.income ? `Sobrou ${pctText(net / real.income)} do que entrou` : 'Nada entrou ainda'),
    bar('Receitas', real.income, 'in', to('receitas')), bar('Despesas', real.spent, 'out', to('gastos')));
}

function paceCard(today) {
  const month = state.month;
  const prev = addMonths(month, -1);
  const cur = spendingCurve(state.d, month, today);
  const old = spendingCurve(state.d, prev, today);
  const total = cur.at(-1) ?? 0;
  const before = old[Math.min(cur.length, old.length) - 1] ?? 0;
  const diff = total - before;
  const name = monthLabel(prev, true);
  return block('w7', 'Despesas do mês', to('gastos'),
    h('div', { class: 'hm-big' }, amount(total)),
    before ? h('p', { class: 'hm-sub' }, h('span', { class: `hm-delta ${diff > 0 ? 'up' : 'down'}` }, icon(diff > 0 ? 'up_trend' : 'down_trend', 14), brl(Math.abs(diff))), `${diff > 0 ? 'a mais' : 'a menos'} que em ${name} até o mesmo dia`)
      : h('p', { class: 'hm-sub' }, 'Sem mês anterior para comparar'),
    cur.length ? sparkArea({
      width: isMobile() ? 340 : 640, height: isMobile() ? 130 : 170, slots: 31, cls: 'spend', label: 'Gasto acumulado no mês comparado com o mês anterior',
      lines: [...(before ? [{ values: old, cls: 'prev' }] : []), { values: cur, area: true }], labels: ['1', '10', '20', '31'], marks: [{ i: cur.length - 1, v: total, on: true }],
      tip: (i) => ({ title: `Até o dia ${i + 1}`, lines: [...(cur[i] !== undefined ? [`${monthLabel(month, true)}: ${brl(cur[i])}`] : []), ...(old[i] !== undefined && before ? [`${name}: ${brl(old[i])}`] : [])] }),
    }) : null,
    before ? h('div', { class: 'hm-legend' }, h('span', {}, h('i', {}), monthLabel(month, true)), h('span', {}, h('i', { class: 'prev' }), name)) : null);
}

function dueCard(x) {
  const rows = x.bills.slice(0, 3);
  return block('w5', 'A pagar', to('apagar'),
    h('div', { class: 'hm-big' }, amount(x.toPay)),
    h('p', { class: 'hm-sub' }, x.bills.length ? `${x.bills.length} contas e faturas já cadastradas` : 'Nenhuma conta futura cadastrada'),
    h('ul', { class: 'hm-list' }, ...rows.map((b) => h('li', {}, h('time', { datetime: b.date }, h('strong', {}, b.date.slice(8)), monthLabel(b.date.slice(0, 7), true)), h('span', { class: 'ell' }, b.description), amount(b.amount)))));
}

function projectedCard(months, pace) {
  const max = Math.max(...months.map((m) => m.total), 1);
  return block('w7', 'Despesas previstas', to('projecao'),
    h('div', { class: 'hm-big' }, amount(months.reduce((s, m) => s + m.total, 0))),
    h('p', { class: 'hm-sub' }, `nos próximos ${months.length} meses`),
    h('div', { class: 'hm-cols' }, ...months.map((m) => h('div', { title: `Já cadastrado ${brl(m.known)} · dia a dia ${brl(m.everyday)}` }, h('span', { class: 'num' }, brlCompact(m.total).replace(/^R\$\s?/, '')),
      h('i', {}, h('b', { class: 'day', style: { height: `${(m.everyday / max) * 100}%` } }), h('b', { class: 'known', style: { height: `${(m.known / max) * 100}%` } })), h('small', {}, monthLabel(m.month, true))))),
    pace ? h('div', { class: 'hm-legend' }, h('span', {}, h('i', {}), 'Já cadastrado'), h('span', {}, h('i', { class: 'day' }), 'Estimativa do dia a dia')) : null);
}

function categoryCard(real) {
  const cats = byCategory(real.events.filter((e) => e.type === 'expense'));
  const top = cats.slice(0, 4);
  const rest = cats.slice(4).reduce((s, c) => s + c.amount, 0);
  if (rest) top.push({ category: 'Demais categorias', amount: rest, color: 'var(--muted-mark)' });
  const rows = top.map((c, i) => ({ ...c, color: i < 4 ? PALETTE[i] : c.color }));
  return block('w5', 'Despesas por categoria', to('gastos'),
    rows.length ? h('div', { class: 'hm-split', 'aria-hidden': 'true' }, ...rows.map((c) => h('i', { style: { width: `${(c.amount / real.spent) * 100}%`, background: c.color } }))) : h('p', { class: 'hm-sub' }, 'Nenhuma despesa paga neste mês'),
    h('ul', { class: 'hm-cats' }, ...rows.map((c) => h('li', {}, h('i', { style: { background: c.color } }), h('span', { class: 'ell' }, c.category), h('small', {}, pctText(c.amount / real.spent)), amount(c.amount)))));
}

export async function renderDashboard() {
  const d = state.d;
  const today = localToday();
  const real = realPosition(d, state.month, today);
  const x = expectedPosition(d, today);
  const f = balanceForecast(d, today, sameDayIn(today, 3));
  const budget = budgetStatus(d, state.month);
  const goals = (d.savingsGoals ?? []).filter((g) => !g.archived).map((g) => ({ g, p: goalProgress(g, d.deposits ?? [], today) })).filter((g) => g.p.status !== 'done').slice(0, 3);
  page('Início', {}, h('div', { class: 'hm' }, ...[
    hero(real, f, today), h('div', { class: 'hm-side' }, monthCard(real), alerts(x, f, today)),
    paceCard(today), dueCard(x), projectedCard(monthlyForecast(d, today, 6), f.pace), categoryCard(real),
    budget.planned && perm('orcamento') ? block('w7', 'Limites do mês', '#/orcamento', h('div', { class: 'hm-big' }, amount(budget.spent)), h('p', { class: 'hm-sub' }, `de ${brl(budget.planned)} planejados`),
      progress(budget.spent / budget.planned, budget.spent > budget.planned ? 'over' : 'ok')) : null,
    goals.length && perm('metas') ? block('w5', 'Metas', '#/metas', h('ul', { class: 'goal-list' }, ...goals.map(({ g, p }) => h('li', {},
      h('div', { class: 'bl-top' }, h('strong', {}, g.name), h('span', { class: 'num' }, pctText(p.ratio))), progress(p.ratio, p.status === 'late' ? 'over' : 'ok', g.color))))) : null,
  ].filter(Boolean)));
}
