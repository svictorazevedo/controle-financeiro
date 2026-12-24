// Forma de pagamento no lançamento de despesa: Pix, débito, dinheiro, boleto ou um cartão (com parcelas).
// Se a pessoa salvar sem escolher, o formulário pergunta (askPayment).
import { state, field } from './ctx.js';
import { h, openDialog, brl, dateBr } from './ui.js';
import { icon } from './icons.js';
import { isCard, invoiceOf, splitInstallments, defaultPayAccount } from './finance.js';

export const METHODS = [
  { value: 'pix', label: 'Pix', icon: 'send' },
  { value: 'debit', label: 'Débito', icon: 'bank' },
  { value: 'cash', label: 'Dinheiro', icon: 'cash' },
  { value: 'boleto', label: 'Boleto', icon: 'receipt' },
];
export const METHOD_LABEL = { pix: 'Pix', debit: 'Débito', cash: 'Dinheiro', boleto: 'Boleto', credit: 'Cartão de crédito', transfer: 'Transferência', other: 'Outro' };

const liveAccounts = () => state.d.accounts.filter((a) => !a.archived);
export const cards = () => liveAccounts().filter((a) => a.kind === 'credit');

/** Chave do botão para um lançamento existente: 'pix' | 'cash' | ... | 'card:<id>' | null. */
export function methodKey(tx) {
  const acc = state.d.accounts.find((a) => a.id === tx?.account_id);
  if (tx?.payment_method === 'credit' || (!tx?.payment_method && acc?.kind === 'credit')) return acc ? `card:${acc.id}` : null;
  if (tx?.payment_method) return tx.payment_method;
  return acc?.kind === 'wallet' ? 'cash' : null;
}

/** Botões (chips) das formas de pagamento + cartões. */
function chipRow(current, onpick) {
  const opts = [...METHODS.map((m) => ({ key: m.value, label: m.label, icon: m.icon })),
    ...cards().map((c) => ({ key: `card:${c.id}`, label: c.name, icon: 'card', color: c.color }))];
  const row = h('div', { class: 'chips pay-chips', role: 'radiogroup', 'aria-label': 'Forma de pagamento' }, ...opts.map((o) => h('button', {
    type: 'button', class: `chip${o.key === current ? ' on' : ''}`, 'data-key': o.key, role: 'radio', 'aria-checked': String(o.key === current),
    style: o.color ? { '--c': o.color } : null, onclick: () => onpick(o.key),
  }, icon(o.icon, 16), h('span', {}, o.label))));
  row.mark = (key) => row.querySelectorAll('.chip').forEach((c) => {
    c.classList.toggle('on', c.dataset.key === key);
    c.setAttribute('aria-checked', String(c.dataset.key === key));
  });
  return row;
}

/** Conta sugerida para a forma de pagamento: a última usada com ela, senão a padrão. */
function suggestedAccount(method) {
  const last = state.d.transactions.find((t) => t.type === 'expense' && t.payment_method === method && t.account_id
    && liveAccounts().some((a) => a.id === t.account_id && a.kind !== 'credit'));
  if (last) return last.account_id;
  if (method === 'cash') return liveAccounts().find((a) => a.kind === 'wallet')?.id ?? '';
  return defaultPayAccount(state.d)?.id ?? '';
}

/**
 * Seletor de forma de pagamento.
 * @param tx lançamento existente (ou modelo) para pré-preencher
 * @param getAmount () => centavos digitados; getDate () => 'AAAA-MM-DD'
 */
export function paymentPicker(tx, { getAmount, getDate }) {
  let key = methodKey(tx);
  const accSel = h('select', { name: 'pay_account' },
    h('option', { value: '' }, 'Sem conta'),
    ...liveAccounts().filter((a) => a.kind !== 'credit').map((a) => h('option', { value: a.id }, a.name)));
  const instSel = h('select', { name: 'installments' }, ...Array.from({ length: 24 }, (_, i) => h('option', { value: String(i + 1) }, i ? `${i + 1}x` : 'À vista')));
  instSel.value = String(tx?.installments ?? 1);
  const hint = h('small', { class: 'hint pay-hint' });
  const accField = field('Saiu de qual conta?', accSel);
  const instField = field('Parcelas', instSel);
  instField.append(hint);
  const chips = chipRow(key, (k) => set(k, true));
  const el = h('div', { class: 'span-2 pay-block' }, h('span', { class: 'lbl' }, 'Como pagou?'), chips, h('div', { class: 'form-grid pay-extra' }, accField, instField));

  function paintHint() {
    if (!key?.startsWith('card:')) return;
    const card = state.d.accounts.find((a) => a.id === key.slice(5));
    const n = Number(instSel.value) || 1;
    const amount = getAmount() || 0;
    const parts = [];
    if (n > 1 && amount) parts.push(`${n}x de ${brl(splitInstallments(amount, n)[1])}`);
    if (isCard(card) && getDate()) parts.push(`${n > 1 ? '1ª parcela na' : 'Entra na'} fatura que vence em ${dateBr(invoiceOf(card, getDate()).due)}`);
    else if (card) parts.push('Cadastre o fechamento e o vencimento deste cartão em Contas para ver a fatura.');
    hint.textContent = parts.join(' · ');
  }
  function set(k, fromUser = false) {
    key = k;
    chips.mark(k);
    const isCardKey = !!k?.startsWith('card:');
    accField.hidden = !k || isCardKey;
    instField.hidden = !isCardKey;
    if (k && !isCardKey && (fromUser || !accSel.value)) {
      accSel.value = suggestedAccount(k);
      accField.querySelector('label').textContent = k === 'cash' ? 'Carteira' : 'Saiu de qual conta?';
    }
    if (!isCardKey) instSel.value = '1';
    paintHint();
  }
  if (tx?.account_id && !key?.startsWith('card:')) accSel.value = state.d.accounts.some((a) => a.id === tx.account_id && a.kind !== 'credit') ? tx.account_id : '';
  set(key);
  instSel.addEventListener('change', paintHint);

  return {
    el,
    key: () => key,
    set,
    refresh: paintHint,
    /** Campos do lançamento: payment_method, account_id, installments (null se não escolheu). */
    value() {
      if (!key) return null;
      if (key.startsWith('card:')) {
        const n = Number(instSel.value) || 1;
        return { payment_method: 'credit', account_id: key.slice(5), installments: n > 1 ? n : null };
      }
      return { payment_method: key, account_id: accSel.value || null, installments: null };
    },
  };
}

/** Pergunta a forma de pagamento (quando a pessoa salvou sem escolher). Resolve com a chave ou null. */
export function askPayment(amount, description) {
  return new Promise((resolve) => {
    let chosen = null;
    const row = chipRow(null, (k) => {
      chosen = k;
      d.close();
    });
    row.classList.add('big');
    const d = openDialog({
      title: 'Como você pagou?', cls: 'ask-pay',
      body: h('div', { class: 'stack' },
        h('p', { class: 'muted' }, `${description || 'Despesa'} · ${brl(amount)}`),
        row,
        h('p', { class: 'hint' }, 'No cartão, o valor só sai da conta no vencimento da fatura.')),
      onClose: () => resolve(chosen),
    });
  });
}
