// Contas: bancárias, carteira, poupança, cartão, investimento — saldo calculado automaticamente.
// Cartão com dia de fechamento e de vencimento mostra as faturas (aberta, fechada a pagar, próximas).
import { sb, q } from '../api.js';
import { state, page, card, canEdit, field, input, select, moneyInput, colorPicker, houseRow, run, reload, emptyState, categoryChip } from '../ctx.js';
import { moneyInHand, accountBalances, localToday, dateFor, movements, sumBy, isCard, cardInvoices, invoiceStatus, defaultPayAccount } from '../finance.js';
import { h, toast, brl, openDialog, confirmDialog, parseMoney, centsToInput, menuButton, monthLabel, dateBr, dateShort } from '../ui.js';
import { icon, ACCOUNT_ICONS } from '../icons.js';
import { openImportDialog } from './import.js';
import { openTransferDialog } from './tx.js';

export const ACCOUNT_KINDS = [
  { value: 'checking', label: 'Conta corrente' }, { value: 'savings', label: 'Poupança' }, { value: 'wallet', label: 'Carteira (dinheiro)' },
  { value: 'credit', label: 'Cartão de crédito' }, { value: 'investment', label: 'Investimento' }, { value: 'other', label: 'Outra' },
];
const kindLabel = (k) => ACCOUNT_KINDS.find((x) => x.value === k)?.label ?? 'Conta';

function accountDialog(acc = null, presetKind = null) {
  const kind0 = acc?.kind ?? presetKind ?? 'checking';
  const payOpts = [{ value: '', label: `Padrão (${defaultPayAccount(state.d)?.name ?? 'primeira conta corrente'})` },
    ...state.d.accounts.filter((a) => !a.archived && a.kind !== 'credit' && a.id !== acc?.id).map((a) => ({ value: a.id, label: a.name }))];
  const f = {
    name: input('name', { required: true, maxlength: 60, value: acc?.name ?? '', placeholder: kind0 === 'credit' ? 'Ex.: Cartão principal, Cartão adicional' : 'Ex.: Nubank, Itaú, Carteira' }),
    kind: select('kind', ACCOUNT_KINDS, kind0),
    opening: moneyInput('opening', { value: acc ? centsToInput(Number(acc.opening_cents)) : '0,00' }),
    closing: input('closing', { type: 'number', min: 1, max: 31, inputmode: 'numeric', placeholder: 'Ex.: 3', value: acc?.closing_day ?? '' }),
    due: input('due', { type: 'number', min: 1, max: 31, inputmode: 'numeric', placeholder: 'Ex.: 10', value: acc?.due_day ?? '' }),
    pay: select('pay', payOpts, acc?.pay_account_id ?? ''),
    since: input('since', { type: 'date', value: acc?.billing_since ?? localToday() }),
    color: colorPicker('color', acc?.color),
    archived: h('input', { type: 'checkbox', name: 'archived', checked: !!acc?.archived }),
  };
  const openingField = field('Saldo inicial', f.opening, { hint: 'Saldo antes do primeiro lançamento no sistema. Use “-” para saldo negativo.' });
  const openingSlot = h('div', { class: 'field-slot' }, openingField);
  const moreGrid = h('div', { class: 'form-grid' },
    field('Fatura paga pela conta', f.pay),
    field('Pagas pelo sistema a partir de', f.since, { hint: 'Faturas que venceram antes desta data foram pagas fora do sistema e não descontam da conta.' }));
  const cardFields = h('div', { class: 'form-grid span-2 card-fields' },
    field('Dia do fechamento', f.closing, { hint: 'Compras a partir deste dia vão para a fatura seguinte.' }),
    field('Dia do vencimento', f.due, { hint: 'Fim de semana ou feriado: próximo dia útil.' }),
    h('details', { class: 'span-2 more' }, h('summary', {}, 'Mais opções do cartão'), moreGrid));
  const sync = () => {
    const credit = f.kind.value === 'credit';
    cardFields.hidden = !credit;
    (credit ? moreGrid : openingSlot).append(openingField);
  };
  const save = h('button', { type: 'submit', class: 'btn' }, icon('check', 18), h('span', {}, 'Salvar'));
  const form = h('form', { class: 'form-grid' },
    field(kind0 === 'credit' && !acc ? 'Nome do cartão' : 'Nome', f.name, { cls: 'span-2' }), field('Tipo', f.kind),
    openingSlot, cardFields,
    h('div', { class: 'field span-2' }, h('span', { class: 'lbl' }, 'Cor'), f.color),
    acc ? h('label', { class: 'check span-2' }, f.archived, ' Arquivar (some dos formulários, mas continua no histórico)') : null,
    h('div', { class: 'dialog-actions span-2' }, save));
  f.kind.addEventListener('change', sync);
  sync();
  const title = acc ? (acc.kind === 'credit' ? 'Editar cartão' : 'Editar conta') : (kind0 === 'credit' ? 'Novo cartão' : 'Nova conta');
  const d = openDialog({ title, body: form });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const opening = parseMoney(f.opening.querySelector('input').value, { allowNegative: true, allowZero: true });
    if (opening === null) return toast('Saldo inicial inválido. Ex.: 1.500,00 ou -200,00', true);
    const credit = f.kind.value === 'credit';
    const closing = credit && f.closing.value ? Number(f.closing.value) : null;
    const due = credit && f.due.value ? Number(f.due.value) : null;
    if (!closing !== !due) return toast('Informe o dia do fechamento e o do vencimento (ou deixe os dois em branco).', true);
    if ([closing, due].some((x) => x !== null && !(x >= 1 && x <= 31))) return toast('Os dias precisam estar entre 1 e 31.', true);
    const row = {
      name: f.name.value.trim(), kind: f.kind.value, opening_cents: opening, color: f.color.value(), archived: f.archived.checked,
      closing_day: closing, due_day: due,
      pay_account_id: credit ? f.pay.value || null : null,
      billing_since: closing ? f.since.value || localToday() : null,
    };
    const ok = await run(save, () => q(acc ? sb.from('accounts').update(row).eq('id', acc.id).select('id').single() : sb.from('accounts').insert(houseRow(row))),
      credit ? 'Cartão salvo.' : 'Conta salva.');
    if (ok) {
      d.close();
      await reload();
    }
  });
}

const STATUS = { open: 'Aberta', closed: 'Fechada · a pagar', paid: 'Paga' };
const invTitle = (inv) => `Fatura de ${monthLabel(inv.due.slice(0, 7))}`;

/** Lista de faturas do cartão (as 3 últimas pagas, a fechada, a aberta e as próximas), com os itens. */
export function invoicesDialog(acc) {
  const today = localToday();
  const all = cardInvoices(state.d, acc);
  const firstOpen = all.findIndex((i) => invoiceStatus(i, today) !== 'paid');
  const start = Math.max((firstOpen < 0 ? all.length : firstOpen) - 3, 0);
  const list = all.slice(start).reverse();
  const body = list.length ? h('div', { class: 'invoice-list' }, ...list.map((inv) => {
    const st = invoiceStatus(inv, today);
    return h('details', { class: `invoice ${st}`, open: inv === all[firstOpen] },
      h('summary', {},
        h('span', { class: 'inv-title' }, h('strong', {}, invTitle(inv)), h('small', { class: 'muted' }, `fecha ${dateBr(inv.closing)} · vence ${dateBr(inv.due)}`)),
        h('span', { class: `tag inv-${st}` }, STATUS[st]),
        h('strong', { class: 'num' }, brl(inv.total))),
      h('ul', { class: 'mv-list' }, ...inv.items.map((it) => h('li', { class: 'mv' },
        h('span', { class: 'mv-main' },
          h('span', { class: 'mv-desc' }, h('span', { class: 'ell' }, it.description), it.parts ? h('span', { class: 'tag' }, `${it.part}/${it.parts}`) : null,
            it.source === 'auto' ? h('span', { class: 'tag' }, 'automático') : null),
          h('span', { class: 'mv-meta' }, dateShort(it.date), ' · ', categoryChip(it.categoryId))),
        h('span', { class: `mv-val num ${it.value < 0 ? 'pos' : 'neg'}` }, it.value < 0 ? `+ ${brl(-it.value)}` : brl(it.value))))));
  })) : emptyState('card', 'Nenhuma fatura ainda', 'Lance compras com este cartão para ver as faturas.');
  openDialog({ title: `Faturas · ${acc.name}`, body, wide: true });
}

/** Resumo das faturas para o card da conta. */
function invoiceStats(acc) {
  const today = localToday();
  const all = cardInvoices(state.d, acc);
  const closed = all.find((i) => invoiceStatus(i, today) === 'closed');
  const open = all.find((i) => invoiceStatus(i, today) === 'open');
  const later = all.filter((i) => i !== open && invoiceStatus(i, today) === 'open');
  return h('dl', { class: 'acc-stats' },
    closed ? h('div', {}, h('dt', {}, `Fechada · vence ${dateShort(closed.due)}`), h('dd', { class: 'num neg' }, brl(closed.total))) : null,
    h('div', {}, h('dt', {}, open ? `Aberta · fecha ${dateShort(open.closing)}` : 'Fatura aberta'), h('dd', { class: 'num' }, brl(open?.total ?? 0))),
    h('div', {}, h('dt', {}, 'Próximas (parcelas)'), h('dd', { class: 'num' }, brl(later.reduce((s, i) => s + i.total, 0)))),
    h('div', {}, h('dt', {}, 'Fecha / vence'), h('dd', {}, `dia ${acc.closing_day} / dia ${acc.due_day}`)));
}

export async function renderAccounts() {
  const d = state.d;
  const today = localToday();
  const now = accountBalances(d, today);
  const end = accountBalances(d, dateFor(state.month, 31));
  const edit = canEdit('contas');
  const monthFlows = (id) => sumBy(movements(d, `${state.month}-01`, dateFor(state.month, 31), { transfers: true }).filter((m) => (m.accountId ?? null) === id));

  const cards = now.accounts.map((r) => {
    const a = r.account;
    const proj = end.accounts.find((x) => x.id === r.id)?.balance ?? r.balance;
    const fl = monthFlows(r.id);
    const cc = isCard(a);
    return h('section', { class: `card account-card${a?.archived ? ' archived' : ''}`, style: { '--c': a?.color || 'var(--muted-mark)' } },
      h('header', { class: 'acc-head' },
        h('span', { class: 'acc-ico lg' }, icon(ACCOUNT_ICONS[a?.kind] ?? 'coins', 22)),
        h('div', { class: 'acc-title' }, h('strong', {}, a?.name ?? 'Sem conta'), h('small', {}, a ? kindLabel(a.kind) : 'Movimentos sem conta definida'),
          a?.archived ? h('span', { class: 'tag' }, 'arquivada') : null),
        a && edit ? menuButton([
          { label: 'Editar', icon: 'pencil', onclick: () => accountDialog(a) },
          cc ? { label: 'Ver faturas', icon: 'receipt', onclick: () => invoicesDialog(a) } : null,
          !a.archived && canEdit('lancamentos') ? { label: a.kind === 'credit' ? 'Importar fatura' : 'Importar extrato', icon: 'upload', onclick: () => openImportDialog({ accountId: a.id }) } : null,
          {
            label: 'Excluir', icon: 'trash', danger: true,
            onclick: async () => {
              if (!await confirmDialog(`Excluir a conta "${a.name}"?`, { title: 'Excluir conta', confirmText: 'Excluir', danger: true, detail: 'Só é possível excluir contas sem lançamentos. Se ela já tem histórico, prefira arquivar.' })) return;
              if (await run(null, () => q(sb.from('accounts').delete().eq('id', a.id)), 'Conta excluída.')) await reload();
            },
          },
        ]) : null),
      h('div', { class: 'acc-balance' }, h('span', {}, cc ? 'Total a pagar (todas as faturas)' : a ? 'Saldo atual' : 'A confirmar (não entra no saldo)'),
        h('strong', { class: `num ${r.balance < 0 ? 'neg' : ''}` }, brl(cc ? -r.balance : r.balance))),
      cc ? invoiceStats(a) : h('dl', { class: 'acc-stats' },
        h('div', {}, h('dt', {}, `Receitas em ${monthLabel(state.month, true)}`), h('dd', { class: 'num pos' }, brl(fl.income))),
        h('div', {}, h('dt', {}, `Despesas em ${monthLabel(state.month, true)}`), h('dd', { class: 'num neg' }, brl(fl.expense))),
        h('div', {}, h('dt', {}, 'Previsto no fim do mês'), h('dd', { class: 'num' }, brl(proj)))),
      a?.kind === 'credit' && !cc && edit ? h('button', { type: 'button', class: 'link', onclick: () => accountDialog(a) }, icon('clock', 16), 'Informar fechamento e vencimento') : null,
      cc ? h('button', { type: 'button', class: 'link', onclick: () => invoicesDialog(a) }, icon('receipt', 16), 'Ver faturas')
        : a ? h('a', { class: 'link', href: `#/relatorios?r=extrato&conta=${a.id}` }, icon('report', 16), 'Ver extrato') : null);
  });

  page('Contas e cartões', {
    subtitle: 'Saldos calculados a partir do saldo inicial e de todos os lançamentos',
    actions: [
      canEdit('lancamentos') && d.accounts.filter((a) => !a.archived).length > 1 ? h('button', { type: 'button', class: 'btn ghost', onclick: () => openTransferDialog() }, icon('repeat', 18), h('span', {}, 'Transferir')) : null,
      edit ? h('button', { type: 'button', class: 'btn ghost', onclick: () => accountDialog(null, 'credit') }, icon('card', 18), h('span', {}, 'Novo cartão')) : null,
      edit ? h('button', { type: 'button', class: 'btn', onclick: () => accountDialog() }, icon('plus', 18), h('span', {}, 'Nova conta')) : null,
    ],
  },
  h('div', { class: 'grid kpis three' },
    h('section', { class: 'card kpi accent' }, h('div', { class: 'kpi-top' }, h('span', { class: 'kpi-ico' }, icon('bank', 20)), h('span', { class: 'kpi-label' }, 'Dinheiro nas contas')),
      h('div', { class: 'kpi-value num' }, brl(moneyInHand(d, today).total)), h('div', { class: 'kpi-sub' }, 'Sem cartões e sem lançamentos sem conta')),
    h('section', { class: 'card kpi' }, h('div', { class: 'kpi-top' }, h('span', { class: 'kpi-ico' }, icon('clock', 20)), h('span', { class: 'kpi-label' }, `Previsto em ${dateFor(state.month, 31).split('-').reverse().join('/')}`)),
      h('div', { class: 'kpi-value num' }, brl(moneyInHand(d, dateFor(state.month, 31)).total)), h('div', { class: 'kpi-sub' }, 'Inclui automáticos, faturas e lançamentos futuros')),
    h('section', { class: 'card kpi' }, h('div', { class: 'kpi-top' }, h('span', { class: 'kpi-ico' }, icon('card', 20)), h('span', { class: 'kpi-label' }, 'Contas com saldo negativo')),
      h('div', { class: 'kpi-value num' }, String(now.accounts.filter((r) => r.balance < 0 && r.account?.kind !== 'credit').length)), h('div', { class: 'kpi-sub' }, 'Sem contar os cartões'))),
  cards.length ? h('div', { class: 'grid accounts' }, ...cards) : card(null, {}, emptyState('bank', 'Nenhuma conta', 'Cadastre suas contas bancárias, carteira e cartões.')));
}
