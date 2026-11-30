// Card "Ciclo do salário" (Painel): cada salário abre um ciclo até a véspera do próximo, e cada gasto
// entra no ciclo pelo dia em que o dinheiro sai de verdade (cartão: no vencimento da fatura).
import { state, card, myResidentId, perm } from '../ctx.js';
import { cycleSummary, localToday, addDays } from '../finance.js';
import { progress } from '../charts.js';
import { h, brl, dateBr, dateShort, monthLabel, pctText } from '../ui.js';
import { icon } from '../icons.js';
import { METHOD_LABEL } from '../payment.js';

const VIA = { ...METHOD_LABEL, card: 'Cartão (faturas)', auto: 'Fixos automáticos', other: 'Sem forma informada' };
const VIA_ICON = { pix: 'send', debit: 'bank', cash: 'cash', boleto: 'receipt', card: 'card', auto: 'repeat', transfer: 'layers', other: 'coins' };

function stat(label, value, cls = '', sub = null) {
  return h('div', { class: 'stat' }, h('span', { class: 'stat-label' }, label), h('strong', { class: `num ${cls}` }, value), sub ? h('small', { class: 'muted' }, sub) : null);
}

function body(date) {
  const today = localToday();
  const c = cycleSummary(state.d, date, today, myResidentId());
  if (!c.salary) {
    return h('div', { class: 'empty small' }, h('div', { class: 'empty-ico' }, icon('repeat', 24)),
      h('strong', {}, 'Cadastre seu salário para ver o ciclo'),
      h('p', {}, 'Em Fixos e recorrentes › Nova renda fixa, escolha "No último dia útil do mês" (ou o dia em que cai). Cada salário vira um ciclo até o próximo, e o sistema mostra de qual salário saiu cada gasto.'),
      perm('recorrentes') ? h('a', { class: 'btn small ghost', href: '#/recorrentes' }, 'Cadastrar renda fixa') : null);
  }
  const current = today >= c.start && today <= c.end;
  const ratio = c.income ? Math.min((c.spent + c.toPay) / c.income, 1.5) : 0;
  const upcoming = c.pending.slice(0, 8);
  return h('div', { class: 'cycle' },
    h('div', { class: 'today-grid' },
      stat('Entrou no ciclo', brl(c.income), 'pos', `${c.incomes.length} entrada(s)`),
      stat(current ? 'Já saiu' : 'Saiu', brl(c.spent), 'neg', `${c.done.length} pagamento(s)`),
      stat('Ainda vai sair', brl(c.toPay), '', `${c.pending.length} até ${dateShort(c.end)}`),
      stat('Sobra prevista', brl(c.left), c.left < 0 ? 'neg' : 'pos',
        current && c.perDay !== null ? `${brl(Math.max(c.perDay, 0))}/dia nos próximos ${c.daysLeft} dia(s)` : null)),
    progress(ratio, ratio > 1 ? 'over' : ratio >= 0.85 ? 'warn' : 'ok'),
    h('div', { class: 'two-cols' },
      h('div', {}, h('h3', { class: 'col-title' }, icon('clock', 16), 'Ainda vai sair neste ciclo'),
        upcoming.length ? h('ul', { class: 'mv-list' }, ...upcoming.map((e) => h('li', { class: 'mv' },
          h('span', { class: 'mv-ico out' }, icon(VIA_ICON[e.via] ?? 'coins', 16)),
          h('span', { class: 'mv-main' }, h('span', { class: 'mv-desc' }, h('span', { class: 'ell' }, e.description)),
            h('span', { class: 'mv-meta' }, dateShort(e.date), ' · ', VIA[e.via] ?? e.via)),
          h('span', { class: 'mv-val num neg' }, brl(e.amount)))),
        c.pending.length > upcoming.length ? h('li', { class: 'muted small' }, `+ ${c.pending.length - upcoming.length} outro(s)`) : null)
          : h('p', { class: 'muted small' }, current ? 'Nada previsto até o próximo salário.' : 'Nada pendente.')),
      h('div', {}, h('h3', { class: 'col-title' }, icon('pie', 16), 'Por onde saiu'),
        c.byVia.length ? h('ul', { class: 'budget-list' }, ...c.byVia.map((v) => h('li', {},
          h('div', { class: 'bl-top' }, h('span', { class: 'cat-chip' }, icon(VIA_ICON[v.via] ?? 'coins', 14), VIA[v.via] ?? v.via), h('span', { class: 'num' }, brl(v.amount))),
          progress(c.income ? v.amount / c.income : 0, 'ok'))))
          : h('p', { class: 'muted small' }, 'Nenhuma saída ainda.'))),
    h('p', { class: 'hint' }, 'Cada gasto conta no ciclo do dia em que o dinheiro sai: Pix, débito e dinheiro no dia; cartão no vencimento da fatura. ',
      `Usado até agora: ${c.income ? pctText((c.spent) / c.income) : '—'} do que entrou.`));
}

/** Card do ciclo com navegação ‹ › entre ciclos. */
export function cycleCard() {
  const today = localToday();
  let date = today;
  const slot = h('div');
  const title = h('h2');
  const sub = h('p', { class: 'card-sub' });
  const paint = () => {
    const c = cycleSummary(state.d, date, today, myResidentId());
    title.textContent = c.salary ? `Ciclo do salário de ${monthLabel(c.month)}` : 'Ciclo do salário';
    sub.textContent = c.salary ? `${dateBr(c.start)} a ${dateBr(c.end)} · próximo salário em ${dateBr(c.next)}` : '';
    slot.replaceChildren(body(date));
    nav.hidden = !c.salary;
    navPrev.onclick = () => { date = addDays(c.start, -1); paint(); };
    navNext.onclick = () => { date = c.next; paint(); };
    navNow.hidden = today >= c.start && today <= c.end;
  };
  const navPrev = h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Ciclo anterior' }, icon('left', 18));
  const navNext = h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Próximo ciclo' }, icon('right', 18));
  const navNow = h('button', { type: 'button', class: 'btn small ghost', onclick: () => { date = today; paint(); } }, 'Atual');
  const nav = h('div', { class: 'cycle-nav' }, navNow, navPrev, navNext);
  const el = h('section', { class: 'card span-3 o-cycle' },
    h('header', { class: 'card-head' }, h('div', {}, title, sub), nav), slot);
  paint();
  return el;
}
