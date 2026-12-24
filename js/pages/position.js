// Painel: separa o que JÁ ACONTECEU (dinheiro nas contas, o que entrou e saiu) do que AINDA VAI
// ACONTECER (contas a pagar, reservas). No topo, a conta que liga os dois: tenho − vou pagar = sobra.
import { state, accountName, perm } from '../ctx.js';
import { realPosition, expectedPosition, localToday } from '../finance.js';
import { h, brl, dateShort, monthLabel } from '../ui.js';
import { icon, ACCOUNT_ICONS } from '../icons.js';
import { openTxDialog, canChangeTx } from './tx.js';

const LIMIT = 5;
const sum = (l) => l.reduce((s, e) => s + e.amount, 0);

/** "amanhã", "em 12 dias", "em 4 meses" */
function dueIn(date, today) {
  const days = Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400000);
  if (days <= 1) return days < 1 ? 'hoje' : 'amanhã';
  return days < 60 ? `em ${days} dias` : `em ${Math.round(days / 30)} meses`;
}

/** Linha de movimento. No futuro o valor fica neutro (ainda não saiu); no passado, com sinal e cor. */
function row(e, meta, { future = false, ico = null } = {}) {
  const isIn = e.type === 'income';
  const tx = e.source === 'tx' ? state.d.transactions.find((t) => t.id === e.id) : null;
  const inner = [
    h('span', { class: `mv-ico ${isIn ? 'in' : 'out'}` }, icon(ico ?? (e.source === 'invoice' ? 'card' : isIn ? 'arrow_in' : 'arrow_out'), 16)),
    h('span', { class: 'mv-main' }, h('span', { class: 'mv-desc' }, h('span', { class: 'ell' }, e.description)), h('span', { class: 'mv-meta' }, meta)),
    h('span', { class: `mv-val num ${future ? '' : isIn ? 'pos' : 'neg'}` }, future ? brl(e.amount) : `${isIn ? '+' : '−'} ${brl(e.amount)}`)];
  return tx && canChangeTx(tx)
    ? h('li', {}, h('button', { type: 'button', class: 'mv tap', title: 'Editar', onclick: () => openTxDialog(tx) }, ...inner))
    : h('li', { class: 'mv' }, ...inner);
}

/** Lista curta; o resto abre em "Ver mais". */
function list(items, meta, opts) {
  const rest = items.slice(LIMIT);
  return [h('ul', { class: 'mv-list' }, ...items.slice(0, LIMIT).map((e) => row(e, meta(e), opts))),
    rest.length ? h('details', { class: 'pos-more' }, h('summary', {}, `Ver mais ${rest.length}`), h('ul', { class: 'mv-list' }, ...rest.map((e) => row(e, meta(e), opts)))) : null];
}

const badge = (iconName, text) => h('span', { class: 'pos-badge' }, icon(iconName, 14), text);
const stat = (label, value, cls = '') => h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, label), h('strong', { class: `num ${cls}` }, value));
const step = (label, value, cls, tone = '') => h('div', { class: `pos-step ${cls}` }, h('span', {}, label), h('strong', { class: `num ${tone}` }, value));
const op = (t) => h('span', { class: 'pos-op', 'aria-hidden': 'true' }, t);

function summary(real, x) {
  return h('section', { class: 'card', 'aria-label': 'Resumo: hoje e futuro' }, h('div', { class: 'pos-sum' },
    step('Tenho hoje', brl(real.total), 'now', real.total < 0 ? 'neg' : ''),
    op('−'), step('Ainda vou pagar', brl(x.toPay), 'later'),
    ...(x.toConfirm ? [op('−'), step('Falta confirmar', brl(x.toConfirm), 'later')] : []),
    ...(x.reserved ? [op('−'), step('Guardado em metas', brl(x.reserved), 'later')] : []),
    op('='), step('Sobra', brl(x.left), 'rest', x.left < 0 ? 'neg' : 'pos')));
}

function nowCard(r) {
  const month = monthLabel(state.month, true);
  return h('section', { class: 'card pos-card pos-now' },
    badge('check', 'Já aconteceu'),
    h('h2', {}, 'Dinheiro que tenho hoje'),
    h('div', { class: `pos-total num ${r.total < 0 ? 'neg' : ''}` }, brl(r.total)),
    h('ul', { class: 'acc-list' }, ...r.accounts.filter((x) => !x.account.archived || x.balance).map((x) => h('li', {},
      h('span', { class: 'acc-ico', style: { '--c': x.account.color || 'var(--muted-mark)' } }, icon(ACCOUNT_ICONS[x.account.kind] ?? 'coins', 16)),
      h('span', { class: 'acc-name' }, x.account.name), h('span', { class: `num ${x.balance < 0 ? 'neg' : ''}` }, brl(x.balance))))),
    h('div', { class: 'pos-stats' }, stat(`Entrou em ${month}`, brl(r.income), 'pos'), stat(`Saiu em ${month}`, brl(r.spent), 'neg')),
    h('h3', { class: 'col-title' }, h('span', {}, 'O que já entrou e saiu'), perm('lancamentos') ? h('a', { class: 'link', href: '#/lancamentos' }, 'Ver todos') : null),
    ...(r.events.length ? list(r.events, (e) => `${dateShort(e.date)} · ${accountName(e.accountId)}`) : [h('p', { class: 'muted small' }, 'Nada entrou nem saiu das contas neste mês.')]));
}

/** Compras e parcelas dentro da fatura. */
function invoiceParts(e) {
  if (e.source !== 'invoice') return null;
  const items = e.invoice.items.filter((i) => i.value > 0);
  if (!items.length) return null;
  const diff = items.reduce((s, i) => s + i.value, 0) - e.amount;
  return h('details', { class: 'pos-more' }, h('summary', {}, `O que tem nesta fatura (${items.length})`),
    h('ul', { class: 'pos-parts' }, ...items.map((i) => h('li', {}, h('span', {}, i.description, i.parts ? ` · parcela ${i.part} de ${i.parts}` : ''), h('span', { class: 'num' }, brl(i.value)))),
      diff > 0 ? h('li', {}, h('span', {}, 'Já pago adiantado'), h('span', { class: 'num' }, `− ${brl(diff)}`)) : null));
}

function laterCard(x, today) {
  const months = new Map();
  for (const b of x.bills) {
    const m = b.date.slice(0, 7);
    if (!months.has(m)) months.set(m, []);
    months.get(m).push(b);
  }
  const all = [...months];
  const later = all.slice(2);
  const block = ([m, items]) => h('section', {}, h('h3', { class: 'col-title' }, h('span', {}, monthLabel(m)), h('span', { class: 'num' }, brl(sum(items)))),
    ...items.flatMap((e) => [h('ul', { class: 'mv-list' }, row(e, `Vence ${dateShort(e.date)} · ${dueIn(e.date, today)}`, { future: true, ico: e.source === 'invoice' ? 'card' : 'clock' })), invoiceParts(e)]));
  return h('section', { class: 'card pos-card pos-later' },
    badge('clock', 'Ainda vai acontecer'),
    h('h2', {}, 'O que ainda vou pagar'),
    h('div', { class: 'pos-total num' }, brl(x.toPay)),
    x.incomes.length ? h('p', { class: 'hint' }, `Previsto para entrar até ${dateShort(x.horizon)}: ${brl(x.toReceive)}`) : null,
    all.length || x.debts.length ? null : h('p', { class: 'muted small' }, 'Nenhuma conta a pagar cadastrada.'),
    ...all.slice(0, 2).map(block),
    later.length ? h('details', { class: 'pos-more' }, h('summary', {}, `Ver os próximos ${later.length} meses: ${brl(sum(later.flatMap(([, i]) => i)))}`), ...later.map(block)) : null,
    ...x.debts.map((d) => h('section', {}, h('h3', { class: 'col-title' }, h('span', {}, d.account.name), h('span', { class: 'num' }, brl(d.amount))),
      h('p', { class: 'hint' }, 'Cartão sem vencimento cadastrado: informe em Contas para ver as faturas.'))),
    x.covered.length ? h('p', { class: 'hint' }, `Faturas já cobertas por pagamento adiantado: ${x.covered.map((c) => dateShort(c.due)).join(', ')}.`) : null,
    x.reserved ? h('p', { class: 'hint' }, `Guardado em metas: ${brl(x.reserved)}`) : null);
}

/** Saídas lançadas sem conta: não dá para saber se já saíram. Fica à parte, como pendência. */
function checkCard(x) {
  if (!x.unassigned.length) return null;
  return h('section', { class: 'card pos-card pos-check' },
    badge('alert', 'Falta confirmar'),
    h('h2', {}, `Você já pagou ${x.unassigned.length === 1 ? 'esta conta' : `estas ${x.unassigned.length} contas`}? ${brl(x.toConfirm)}`),
    h('p', { class: 'hint' }, 'Foram lançadas sem dizer de qual conta o dinheiro saiu. Toque em cada uma: se já pagou, escolha a conta; se era só estimativa, exclua.'),
    ...list([...x.unassigned].reverse(), (e) => `Lançado em ${dateShort(e.date)}`, { future: true, ico: 'alert' }));
}

export function positionPanels() {
  const today = localToday();
  const real = realPosition(state.d, state.month, today);
  const x = expectedPosition(state.d, today);
  return h('div', { class: 'pos-wrap' }, summary(real, x), h('div', { class: 'grid pos-grid' }, nowCard(real), laterCard(x, today)), checkCard(x));
}
