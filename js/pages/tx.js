// Diálogo de lançamento (entrada/despesa) + comprovante. Usado no botão "Novo lançamento", na lista,
// no calendário e no painel.
import { sb, q } from '../api.js';
import { state, field, input, select, moneyInput, categorySelect, accountOptions, residentsOptions, myResidentId, houseRow, run, reload, isAdmin, canEdit } from '../ctx.js';
import { h, openDialog, segmented, parseMoney, centsToInput, toast, confirmDialog, dateBr, brl } from '../ui.js';
import { icon } from '../icons.js';
import { localToday, addDays, isTransfer } from '../finance.js';
import { paymentPicker, askPayment, methodKey } from '../payment.js';

const MAX_FILE = 5 * 1024 * 1024;
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

export const canChangeTx = (t) => canEdit('lancamentos')
  && (isAdmin() || t.created_by === state.user.id || t.createdBy === state.user.id || ((t.resident_id ?? t.residentId) && (t.resident_id ?? t.residentId) === myResidentId()));

/**
 * @param tx linha da tabela transactions (para editar) ou null
 * @param defaults { type, date }
 */
export function openTxDialog(src = null, defaults = {}) {
  // defaults.copy: usa src como modelo de um lançamento NOVO (duplicar)
  const tx = src && !defaults.copy ? src : null;
  const base = src ?? null;
  let type = base?.type ?? defaults.type ?? 'expense';
  const today = localToday();
  const f = {
    amount: moneyInput('amount', { required: true, value: base ? centsToInput(Number(base.amount_cents)) : '' }),
    description: input('description', { required: true, maxlength: 120, placeholder: type === 'income' ? 'Ex.: Salário de novembro' : 'Ex.: Supermercado', value: base?.description ?? '' }),
    date: input('date', { type: 'date', required: true, value: tx?.date ?? defaults.date ?? (today.startsWith(state.month) ? today : `${state.month}-01`) }),
    account: select('account', accountOptions(true), base ? base.account_id ?? '' : (defaults.accountId ?? state.d.accounts.find((a) => !a.archived)?.id ?? '')),
    resident: select('resident', residentsOptions(true), base ? base.resident_id ?? '' : myResidentId()),
    file: input('file', { type: 'file', accept: 'image/jpeg,image/png,image/webp,application/pdf', class: 'file-input' }),
  };
  const catWrap = h('div', { class: 'field-slot' });
  let cat;
  const paintCat = (val = '') => {
    cat = categorySelect('category', type, val);
    catWrap.replaceChildren(field('Categoria', cat));
  };
  paintCat(base?.category_id ?? '');

  // Despesa: "Como pagou?" (Pix, débito, dinheiro, boleto ou cartão). Receita: só a conta.
  const pay = paymentPicker(base ?? (defaults.accountId ? { account_id: defaults.accountId } : null), {
    getAmount: () => parseMoney(f.amount.querySelector('input').value),
    getDate: () => f.date.value,
  });
  const accountField = field('Conta', f.account);
  const syncType = () => {
    pay.el.hidden = type !== 'expense';
    accountField.hidden = type === 'expense';
  };
  f.amount.querySelector('input').addEventListener('input', pay.refresh);
  f.date.addEventListener('change', pay.refresh);

  const kind = segmented('kind', [
    { value: 'expense', label: 'Despesa', icon: 'arrow_out', cls: 'seg-expense' },
    { value: 'income', label: 'Receita', icon: 'arrow_in', cls: 'seg-income' },
    ...(!tx && state.d.accounts.filter((a) => !a.archived).length > 1 ? [{ value: 'transfer', label: 'Transferir', icon: 'repeat' }] : []),
  ], type, (v) => {
    if (v === 'transfer') {
      const typed = f.amount.querySelector('input').value;
      d.close();
      openTransferDialog(typed);
      return;
    }
    type = v;
    syncType();
    paintCat('');
    f.description.placeholder = type === 'income' ? 'Ex.: Salário de novembro' : 'Ex.: Supermercado';
  });

  let removeAttachment = false;
  const attachInfo = h('div', { class: 'attach-current' });
  if (tx?.attachment_path) {
    attachInfo.append(icon('clip', 16), h('span', {}, 'Comprovante anexado'),
      h('button', { type: 'button', class: 'link', onclick: () => viewAttachment(tx.attachment_path) }, 'ver'),
      h('button', {
        type: 'button', class: 'link danger',
        onclick: () => {
          removeAttachment = true;
          attachInfo.replaceChildren(h('span', { class: 'hint' }, 'O comprovante será removido ao salvar.'));
        },
      }, 'remover'));
  }
  const fileLabel = h('label', { class: 'dropzone', for: f.file.id ||= `f-${Math.random().toString(36).slice(2, 9)}` },
    icon('upload', 20), h('span', { class: 'dz-text' }, tx?.attachment_path ? 'Trocar comprovante' : 'Anexar comprovante (foto ou PDF, até 5 MB)'));
  f.file.addEventListener('change', () => {
    const file = f.file.files[0];
    fileLabel.querySelector('.dz-text').textContent = file ? `${file.name} (${Math.ceil(file.size / 1024)} KB)` : 'Anexar comprovante';
  });

  // Sugestões de descrição a partir do histórico: escolher uma já preenche categoria e conta.
  const history = new Map();
  for (const t of state.d.transactions) {
    const k = t.description.trim().toLowerCase();
    if (!history.has(`${t.type}|${k}`)) history.set(`${t.type}|${k}`, t);
  }
  const listId = `dl-${Math.random().toString(36).slice(2, 8)}`;
  const datalist = h('datalist', { id: listId });
  const paintSuggestions = () => datalist.replaceChildren(...[...history.values()].filter((t) => t.type === type).slice(0, 80)
    .map((t) => h('option', { value: t.description })));
  paintSuggestions();
  f.description.setAttribute('list', listId);
  f.description.setAttribute('autocomplete', 'off');
  f.description.setAttribute('enterkeyhint', 'next');
  f.description.addEventListener('change', () => {
    if (tx) return;
    const hit = history.get(`${type}|${f.description.value.trim().toLowerCase()}`);
    if (!hit) return;
    if (!cat.value && hit.category_id && state.d.categories.some((c) => c.id === hit.category_id)) paintCat(hit.category_id);
    if (hit.account_id && state.d.accounts.some((a) => a.id === hit.account_id && !a.archived)) f.account.value = hit.account_id;
    // mesma forma de pagamento da última vez (ex.: "Estacionamento" → Dinheiro)
    if (type === 'expense' && !pay.key()) {
      const k = methodKey(hit);
      if (k && (!k.startsWith('card:') || state.d.accounts.some((a) => a.id === k.slice(5) && !a.archived))) {
        pay.set(k);
        if (!k.startsWith('card:') && hit.account_id) pay.el.querySelector('select[name=pay_account]').value = hit.account_id;
      }
    }
  });
  kind.addEventListener('change', paintSuggestions);

  // Atalhos de data
  const yesterday = addDays(today, -1);
  const dateChips = h('div', { class: 'chips quick-dates' }, ...[['Hoje', today], ['Ontem', yesterday]].map(([label, val]) => h('button', {
    type: 'button', class: 'chip', 'data-date': val,
    onclick: () => {
      f.date.value = val;
      markDate();
    },
  }, label)));
  const markDate = () => dateChips.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.date === f.date.value));
  f.date.addEventListener('change', markDate);
  markDate();
  const dateField = field('Data', f.date);
  dateField.append(dateChips);

  const save = h('button', { class: 'btn', type: 'submit' }, icon('check', 18), h('span', {}, tx ? 'Salvar alteração' : 'Salvar'));
  const again = tx ? null : h('button', { class: 'btn ghost', type: 'submit', value: 'again' }, 'Salvar e lançar outro');
  const extraActions = tx ? h('div', { class: 'dialog-extra' },
    h('button', { type: 'button', class: 'btn ghost small', onclick: () => { d.close(); openTxDialog(tx, { copy: true, date: today }); } }, icon('layers', 16), h('span', {}, 'Duplicar')),
    canChangeTx(tx) ? h('button', { type: 'button', class: 'btn ghost small danger-text', onclick: () => { d.close(); deleteTx(tx); } }, icon('trash', 16), h('span', {}, 'Excluir')) : null) : null;
  const form = h('form', { class: 'form-grid tx-form', novalidate: false },
    h('div', { class: 'span-2' }, kind),
    field('Valor', f.amount, { cls: 'big-money' }), dateField,
    field('Descrição', f.description, { cls: 'span-2' }), datalist,
    catWrap, accountField, pay.el,
    field('Pessoa', f.resident, { cls: 'span-2' }),
    h('div', { class: 'span-2 attach' }, attachInfo, fileLabel, f.file),
    extraActions ? h('div', { class: 'span-2' }, extraActions) : null,
    h('div', { class: 'dialog-actions span-2' }, again, save));

  syncType();
  const d = openDialog({ title: tx ? 'Editar lançamento' : 'Novo lançamento', body: form, cls: 'tx-dialog' });
  if (!tx) f.amount.querySelector('input').focus();
  f.amount.querySelector('input').setAttribute('enterkeyhint', 'next');

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const keepOpen = ev.submitter?.value === 'again';
    const amount = parseMoney(f.amount.querySelector('input').value);
    if (!amount) return toast('Informe um valor válido, ex.: 125,90', true);
    const file = f.file.files[0];
    if (file && !TYPES[file.type]) return toast('O comprovante precisa ser JPG, PNG, WEBP ou PDF.', true);
    if (file && file.size > MAX_FILE) return toast('O comprovante passa de 5 MB.', true);
    const row = {
      type, description: f.description.value.trim(), amount_cents: amount, date: f.date.value,
      category_id: cat.value || null, account_id: f.account.value || null, resident_id: f.resident.value || null,
      payment_method: type === 'income' && base?.type === 'income' && isTransfer(base) ? 'transfer' : null, installments: null,
    };
    if (type === 'expense') {
      // Despesa nova sem forma de pagamento: pergunta antes de salvar.
      if (!pay.key() && !tx) {
        const k = await askPayment(amount, row.description);
        if (!k) return;
        pay.set(k, true);
      }
      const p = pay.value();
      if (p) Object.assign(row, p);
      else row.account_id = tx?.account_id ?? null;   // lançamento antigo sem forma: mantém a conta
    }
    const ok = await run(ev.submitter, async () => {
      let uploaded = null;
      if (file) {
        uploaded = `${state.houseId}/${crypto.randomUUID()}.${TYPES[file.type]}`;
        await q(sb.storage.from('receipts').upload(uploaded, file, { contentType: file.type, upsert: false }));
        row.attachment_path = uploaded;
      } else if (removeAttachment) row.attachment_path = null;
      try {
        if (tx) await q(sb.from('transactions').update(row).eq('id', tx.id).select('id').single());
        else await q(sb.from('transactions').insert(houseRow(row)));
      } catch (e) {
        if (uploaded) await sb.storage.from('receipts').remove([uploaded]);
        throw e;
      }
      if (tx?.attachment_path && (uploaded || removeAttachment)) await sb.storage.from('receipts').remove([tx.attachment_path]);
    }, tx ? 'Lançamento atualizado.' : `${type === 'income' ? 'Receita' : 'Despesa'} de ${brl(amount)} lançada.`);
    if (!ok) return;
    defaults.onSaved?.();
    if (keepOpen) {
      f.amount.querySelector('input').value = '';
      f.description.value = '';
      f.file.value = '';
      pay.set(null);
      fileLabel.querySelector('.dz-text').textContent = 'Anexar comprovante (foto ou PDF, até 5 MB)';
      history.set(`${type}|${row.description.toLowerCase()}`, row);
      paintSuggestions();
      f.amount.querySelector('input').focus();
      reload();
    } else {
      d.close();
      await reload();
    }
  });
}

/** Transferência entre contas próprias: grava a despesa de uma e a entrada na outra (fora dos totais). */
export function openTransferDialog(amountText = '') {
  const live = state.d.accounts.filter((a) => !a.archived);
  const opts = live.map((a) => ({ value: a.id, label: a.name }));
  const f = {
    amount: moneyInput('amount', { required: true, value: amountText }),
    date: input('date', { type: 'date', required: true, value: localToday() }),
    from: select('from', opts, live.find((a) => a.kind !== 'credit')?.id ?? live[0]?.id ?? ''),
    to: select('to', opts, live.filter((a) => a.kind !== 'credit')[1]?.id ?? live[1]?.id ?? ''),
  };
  const save = h('button', { class: 'btn', type: 'submit' }, icon('check', 18), h('span', {}, 'Transferir'));
  const form = h('form', { class: 'form-grid' },
    field('Valor', f.amount, { cls: 'big-money' }), field('Data', f.date),
    field('De', f.from), field('Para', f.to),
    h('p', { class: 'hint span-2' }, 'Muda o saldo das duas contas, mas não conta como gasto nem como receita. Para um cartão, abate a fatura.'),
    h('div', { class: 'dialog-actions span-2' }, save));
  const d = openDialog({ title: 'Transferir entre contas', body: form });
  f.amount.querySelector('input').focus();
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const amount = parseMoney(f.amount.querySelector('input').value);
    if (!amount) return toast('Informe um valor válido, ex.: 125,90', true);
    if (f.from.value === f.to.value) return toast('Escolha duas contas diferentes.', true);
    const name = (id) => live.find((a) => a.id === id)?.name ?? '';
    const row = { amount_cents: amount, date: f.date.value, category_id: null, resident_id: myResidentId() || null, payment_method: 'transfer', installments: null };
    const ok = await run(save, () => q(sb.from('transactions').insert([
      houseRow({ ...row, type: 'expense', account_id: f.from.value, description: `Transferência para ${name(f.to.value)}` }),
      houseRow({ ...row, type: 'income', account_id: f.to.value, description: `Transferência de ${name(f.from.value)}` }),
    ])), `Transferência de ${brl(amount)} lançada.`);
    if (!ok) return;
    d.close();
    await reload();
  });
}

export async function deleteTx(tx) {
  const ok = await confirmDialog(`Excluir "${tx.description}" de ${dateBr(tx.date)} (${brl(Number(tx.amount_cents))})?`, {
    title: 'Excluir lançamento', confirmText: 'Excluir', danger: true, detail: tx.attachment_path ? 'O comprovante também será apagado.' : null,
  });
  if (!ok) return;
  const done = await run(null, async () => {
    // A foto de um cupom fiscal (tela Compras) é compartilhada com o lançamento: nesse caso ela fica.
    let shared = false;
    if (tx.attachment_path) {
      const { data } = await sb.from('shop_receipts').select('id').eq('transaction_id', tx.id).limit(1);
      shared = !!data?.length;
    }
    await q(sb.from('transactions').delete().eq('id', tx.id));
    if (tx.attachment_path && !shared) await sb.storage.from('receipts').remove([tx.attachment_path]);
  }, 'Lançamento excluído.');
  if (done) await reload();
}

/** Mostra o comprovante (link temporário de 2 minutos). */
export async function viewAttachment(path) {
  const data = await run(null, () => q(sb.storage.from('receipts').createSignedUrl(path, 120)));
  if (!data?.signedUrl) return;
  const url = data.signedUrl;
  const isPdf = path.endsWith('.pdf');
  openDialog({
    title: 'Comprovante', wide: !isPdf,
    body: h('div', { class: 'stack center' },
      isPdf ? h('div', { class: 'empty' }, h('div', { class: 'empty-ico' }, icon('report', 28)), h('strong', {}, 'Comprovante em PDF'))
        : h('img', { src: url, alt: 'Comprovante', class: 'receipt-img' }),
      h('a', { class: 'btn', href: url, target: '_blank', rel: 'noopener noreferrer' }, icon('eye', 18), h('span', {}, 'Abrir em nova aba'))),
  });
}
