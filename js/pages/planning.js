// Planejamento por prioridades: o que se pretende gastar no ano, por prioridade, comparado com o que deve entrar.
// Só plano: nada daqui mexe em saldo, lançamento, orçamento ou relatório.
import { sb, q } from '../api.js';
import { state, page, card, canEdit, field, input, select, moneyInput, colorPicker, houseRow, run, reload, routeParams, emptyState } from '../ctx.js';
import { KINDS, kindLabel, isMonthly, planYear, itemYear, itemInMonth, itemDone, activeInMonth, doneInMonth, isPaid, paidMonths, paidPatch } from '../planning.js';
import { h, brl, openDialog, confirmDialog, parseMoney, centsToInput, toast, pctText, menuButton } from '../ui.js';
import { localToday } from '../finance.js';
import { icon } from '../icons.js';
import { progress } from '../charts.js';
import { amount, block } from './dashboard.js';

const MES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const STATUS = {
  ok: ['Cabe no mês', 'check', 'good'], tight: ['No limite', 'alert', 'warn'], over: ['Passou do que entra', 'alert', 'bad'], empty: ['Nada planejado', 'minus', 'muted'],
};
const PAID = { pending: 'Pendente', partial: 'Pago em parte', paid: 'Pago' };
const VIEWS = [['resumo', 'Resumo'], ['prioridades', 'Prioridades e despesas'], ['receitas', 'Receitas']];
// Escolhas guardadas enquanto o app está aberto. month = mês do resumo; fmonth = filtro da lista de despesas (null = ano todo).
const ui = { year: null, month: null, kind: '', fmonth: null, open: new Set() };
/** Link do resumo para a lista de despesas, já no mês certo (null = ano todo). */
const toList = (month) => ({ href: '#/planejamento?v=prioridades', onclick: () => { ui.fmonth = month; ui.kind = ''; } });

const plan = () => state.d.plan;
const statusTag = (s) => h('span', { class: `status ${STATUS[s][2]}` }, icon(STATUS[s][1], 14), STATUS[s][0]);
const monthOpts = (none = null) => [...(none ? [{ value: '', label: none }] : []), ...MONTHS.map((m, i) => ({ value: String(i + 1), label: m }))];

async function save(btn, table, row, id, msg) {
  return run(btn, () => q(id ? sb.from(table).update(row).eq('id', id).select('id').single() : sb.from(table).insert(houseRow(row))), msg);
}
async function remove(table, id, question, detail = null) {
  if (!await confirmDialog(question, { title: 'Excluir', confirmText: 'Excluir', danger: true, detail })) return;
  if (await run(null, () => q(sb.from(table).delete().eq('id', id)), 'Excluído.')) await reload();
}

/** Marca ou desmarca como pago: a tela refaz a conta na hora e grava em seguida (uma gravação por vez, na ordem dos toques). */
let saving = Promise.resolve();
function togglePaid(it, month, paid) {
  const patch = paidPatch(it, month, paid);
  Object.assign(it, patch);
  renderPlanning();
  document.querySelector(`.pl-check input[data-id="${it.id}"]`)?.focus({ preventScroll: true });
  if (paid && !it.amount_cents) toast('Marcada como paga. Informe o valor para ela entrar na conta.');
  saving = saving.then(async () => {
    if (!await run(null, () => q(sb.from('plan_items').update(patch).eq('id', it.id).select('id').single()))) await reload();
  }).catch(() => {});
}

// ---------------------------------------------------------------- diálogos
function tapDialog(tap = null) {
  const f = {
    name: input('name', { required: true, maxlength: 60, value: tap?.name ?? '', placeholder: 'Ex.: Necessidades vitais' }),
    hint: input('hint', { maxlength: 200, value: tap?.hint ?? '', placeholder: 'Ex.: Paga primeiro, sempre' }),
    color: colorPicker('color', tap?.color),
  };
  const btn = h('button', { type: 'submit', class: 'btn' }, icon('check', 18), h('span', {}, 'Salvar'));
  const form = h('form', { class: 'stack' }, field('Nome da prioridade', f.name), field('Regra', f.hint, { hint: 'Uma frase para lembrar quando gastar aqui e quando segurar.' }),
    field('Cor', f.color), h('div', { class: 'dialog-actions' }, btn));
  const d = openDialog({ title: tap ? 'Editar prioridade' : 'Nova prioridade', body: form });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const row = { name: f.name.value.trim(), hint: f.hint.value.trim() || null, color: f.color.querySelector('input:checked')?.value ?? null };
    if (!tap) row.position = Math.min(Math.max(-1, ...plan().taps.map((t) => t.position)) + 1, 999);
    if (await save(btn, 'plan_taps', row, tap?.id, 'Prioridade salva.')) {
      d.close();
      await reload();
    }
  });
}

function itemDialog(it = null, tapId = null) {
  const taps = planYear(plan(), ui.year).byTap.map((x) => x.tap);
  if (!taps.length) return toast('Crie uma prioridade primeiro.', true);
  const f = {
    name: input('name', { required: true, maxlength: 120, value: it?.name ?? '', placeholder: 'Ex.: Conta de luz' }),
    tap: select('tap', taps.map((t) => ({ value: t.id, label: t.name })), it?.tap_id ?? tapId ?? taps[0].id),
    kind: select('kind', KINDS, it?.kind ?? 'fixed'),
    amount: moneyInput('amount', { value: it?.amount_cents ? centsToInput(Number(it.amount_cents)) : '' }),
    start: select('start', monthOpts(), String(it?.start_month ?? 1)),
    end: select('end', monthOpts(), String(it?.end_month ?? 12)),
    month: select('month', monthOpts('Ainda não sei'), it && !isMonthly(it.kind) ? String(it.start_month ?? '') : it ? '' : String(ui.fmonth ?? '')),
    note: input('note', { maxlength: 300, value: it?.note ?? '', placeholder: 'Por que está nesta prioridade?' }),
    status: select('status', Object.entries(PAID).map(([value, label]) => ({ value, label })), it?.status ?? 'pending'),
    paid: moneyInput('paid', { value: it?.paid_cents != null ? centsToInput(Number(it.paid_cents)) : '' }),
  };
  const amountF = field('Valor', f.amount);
  const range = [field('De', f.start), field('Até', f.end)];
  const monthF = field('Mês previsto', f.month);
  const statusF = field('Situação no plano', f.status);
  const paidF = field('Quanto pagou', f.paid);
  const hint = h('p', { class: 'hint span-2' });
  const sync = () => {
    const monthly = isMonthly(f.kind.value);
    range.forEach((x) => { x.hidden = !monthly; });
    monthF.hidden = monthly;
    statusF.hidden = monthly;
    paidF.hidden = monthly || f.status.value === 'pending';
    hint.textContent = `${monthly ? 'Para marcar como paga, escolha o mês na lista de despesas e toque no check. ' : ''}Marcar como pago só atualiza o plano. Não cria lançamento nem muda o saldo.`;
    amountF.querySelector('label').textContent = monthly ? 'Valor por mês' : 'Valor total';
  };
  f.kind.addEventListener('change', sync);
  f.status.addEventListener('change', sync);
  sync();
  const btn = h('button', { type: 'submit', class: 'btn' }, icon('check', 18), h('span', {}, 'Salvar'));
  const form = h('form', { class: 'form-grid' }, field('Despesa', f.name, { cls: 'span-2' }), field('Prioridade', f.tap), field('Tipo', f.kind),
    amountF, monthF, ...range, field('Observação', f.note, { cls: 'span-2' }), statusF, paidF, hint,
    h('div', { class: 'dialog-actions span-2' }, btn));
  const d = openDialog({ title: it ? 'Editar despesa planejada' : `Nova despesa planejada em ${ui.year}`, body: form });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const text = f.amount.querySelector('input').value.trim();
    const cents = text ? parseMoney(text) : null;
    if (text && !cents) return toast('Informe um valor válido, ex.: 125,90', true);
    const monthly = isMonthly(f.kind.value);
    const start = Number(monthly ? f.start.value : f.month.value) || null;
    const end = monthly ? Number(f.end.value) : null;
    if (monthly && end < start) return toast('O mês final vem antes do inicial.', true);
    const paidText = f.paid.querySelector('input').value.trim();
    const status = monthly ? 'pending' : f.status.value;
    const paid = status === 'pending' || !paidText ? null : parseMoney(paidText, { allowZero: true });
    if (status === 'partial' && !paid) return toast('Informe quanto já pagou.', true);
    const row = {
      name: f.name.value.trim(), tap_id: f.tap.value, kind: f.kind.value, amount_cents: cents, start_month: start, end_month: end,
      note: f.note.value.trim() || null, status, paid_cents: paid,
      paid_months: monthly ? paidMonths({ paid_months: it?.paid_months, start_month: start, end_month: end }) : [], year: it?.year ?? ui.year,
    };
    if (await save(btn, 'plan_items', row, it?.id, 'Despesa salva no plano.')) {
      d.close();
      await reload();
    }
  });
}

function incomeDialog(inc = null) {
  const name = input('name', { required: true, maxlength: 80, value: inc?.name ?? '', placeholder: 'Ex.: Salário' });
  const cells = MES.map((m, i) => moneyInput(`m${i}`, { value: inc && Number(inc.month_cents[i]) ? centsToInput(Number(inc.month_cents[i])) : '', 'aria-label': m }));
  const val = (c) => c.querySelector('input');
  const repeat = h('button', { type: 'button', class: 'btn small ghost', onclick: () => cells.forEach((c) => { val(c).value = val(cells[0]).value; }) }, icon('layers', 16), h('span', {}, 'Repetir janeiro em todos os meses'));
  const btn = h('button', { type: 'submit', class: 'btn' }, icon('check', 18), h('span', {}, 'Salvar'));
  const form = h('form', { class: 'form-grid' }, field('Fonte da receita', name, { cls: 'span-2' }), h('div', { class: 'span-2' }, repeat),
    ...cells.map((c, i) => field(MES[i], c)), h('div', { class: 'dialog-actions span-2' }, btn));
  const d = openDialog({ title: inc ? 'Editar receita prevista' : `Nova receita prevista em ${ui.year}`, body: form });
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const values = cells.map((c) => (val(c).value.trim() ? parseMoney(val(c).value, { allowZero: true }) : 0));
    if (values.some((v) => v === null || Number.isNaN(v))) return toast('Há um valor inválido. Use o formato 125,90', true);
    if (await save(btn, 'plan_incomes', { name: name.value.trim(), month_cents: values, year: inc?.year ?? ui.year }, inc?.id, 'Receita salva no plano.')) {
      d.close();
      await reload();
    }
  });
}

// ---------------------------------------------------------------- telas
/** Barra de pago x falta pagar. */
const paidLine = (done, total) => h('div', { class: 'pl-paid' }, progress(total ? done / total : 0, 'ok', 'var(--pos)'),
  h('p', {}, h('span', {}, 'Já pago ', h('strong', { class: 'num pos' }, brl(done))), h('span', {}, 'Falta pagar ', h('strong', { class: 'num' }, brl(total - done)))));

function yearBars(p) {
  const max = Math.max(...p.months.flatMap((m) => [m.income, m.planned]), 1);
  return h('div', { class: 'pl-year', role: 'group', 'aria-label': 'Meses do ano' }, ...p.months.map((m) => h('button', {
    type: 'button', class: `pl-m ${m.status}`, 'aria-pressed': String(m.m === ui.month),
    'aria-label': `${MONTHS[m.m - 1]}: ${STATUS[m.status][0]}. Planejado ${brl(m.planned)}, entra ${brl(m.income)}`,
    onclick: () => { ui.month = m.m; renderPlanning(); },
  }, h('span', { class: 'pl-bar' }, h('i', { class: 'out', style: { height: `${(m.planned / max) * 100}%` } }), h('i', { class: 'inc', style: { bottom: `${(m.income / max) * 100}%` } })), MES[m.m - 1])));
}

function yearCard(p) {
  const over = p.months.filter((x) => x.status === 'over').length;
  const fact = (label, value, cls = '') => h('div', {}, h('span', {}, label), h('strong', { class: `num ${cls}` }, value));
  return h('section', { class: 'hm-hero' }, h('header', {}, h('h2', {}, `Planejado para gastar em ${p.year}`), h('a', toList(null), `${p.items.length} despesas`, icon('right', 16))),
    h('div', { class: 'hm-balance' }, amount(p.total)),
    h('div', { class: 'pl-facts' }, fact('Deve entrar', brl(p.income)), fact(p.left < 0 ? 'Falta no ano' : 'Sobra no ano', brl(Math.abs(p.left)), p.left < 0 ? 'neg' : 'pos'),
      fact('Não cabem', over === 1 ? '1 mês' : `${over} meses`, over ? 'neg' : '')),
    p.total ? paidLine(p.done, p.total) : null,
    yearBars(p),
    h('div', { class: 'hm-legend pl-wrap' }, h('span', {}, h('i', { class: 'pl-inc' }), 'Deve entrar'), h('span', {}, h('i', { class: 'pl-ok' }), 'Cabe'), h('span', {}, h('i', { class: 'pl-tight' }), 'No limite'), h('span', {}, h('i', { class: 'pl-over' }), 'Passou')));
}

function monthResult(p, m, name) {
  const max = Math.max(m.income, m.planned, 1);
  const bar = (label, v, cls) => h('div', { class: 'hm-flow' }, h('span', {}, label), amount(v), h('i', {}, h('b', { class: cls, style: { width: `${(v / max) * 100}%` } })));
  return block('', `${name[0].toUpperCase()}${name.slice(1)} de ${p.year}`, null,
    h('div', { class: 'hm-big' }, amount(m.left, m.left < 0 ? 'neg' : 'pos')),
    h('p', { class: 'hm-sub' }, m.status === 'empty' ? 'Nada planejado neste mês' : m.left < 0 ? 'O plano passa do que deve entrar' : `Usa ${pctText(m.planned / m.income)} do que deve entrar`), statusTag(m.status),
    bar('Deve entrar', m.income, 'in'), bar('Planejado', m.planned, 'out'),
    m.planned ? paidLine(m.done, m.planned) : null,
    h('a', { class: 'btn ghost pl-see', ...toList(m.m) }, icon('list', 18), h('span', {}, `Ver despesas de ${name}`)));
}

function resumo(p) {
  const m = p.months[ui.month - 1];
  const name = MONTHS[m.m - 1];
  const alert = (title, text) => h('a', { class: 'hm-alert', ...toList(null) }, icon('alert', 20), h('span', {}, h('strong', {}, title), text), icon('right', 16));
  const taps = p.byTap.map((t) => ({ name: t.tap.name, color: t.tap.color ?? 'var(--muted-mark)', v: t.month(m.m) }));
  const share = (v) => (m.planned ? v / m.planned : 0);
  const kinds = [['Despesas fixas', m.byKind.fixed], ['Despesas variáveis', m.byKind.variable], ['Dívidas', m.byKind.debt], ['Compras únicas e anuais', m.byKind.once + m.byKind.yearly]];
  const tapsBlock = block('w7', `Prioridades em ${name}`, '#/planejamento?v=prioridades',
    h('div', { class: 'hm-split', 'aria-hidden': 'true' }, ...taps.filter((t) => t.v).map((t) => h('i', { style: { width: `${share(t.v) * 100}%`, background: t.color } }))),
    h('ul', { class: 'hm-cats' }, ...taps.map((t) => h('li', {}, h('i', { style: { background: t.color } }), h('span', { class: 'ell' }, t.name), h('small', {}, pctText(share(t.v))), amount(t.v)))));
  tapsBlock.querySelector('a')?.addEventListener('click', toList(m.m).onclick);
  return h('div', { class: 'hm' },
    yearCard(p),
    h('div', { class: 'hm-side' }, monthResult(p, m, name), p.undated.length || p.noValue.length ? h('div', { class: 'hm-alerts' },
      p.undated.length ? alert(`${p.undated.length} compras sem mês`, `${brl(p.undatedTotal)} fora dos meses`) : null, p.noValue.length ? alert(`${p.noValue.length} despesas sem valor`, p.noValue.map((i) => i.name).join(', ')) : null) : null),
    tapsBlock,
    block('w5', `Tipos de despesa em ${name}`, null, h('ul', { class: 'hm-cats' }, ...kinds.map(([label, v]) => h('li', {}, h('span', { class: 'ell' }, label), h('small', {}, pctText(share(v))), amount(v))))));
}

function when(it) {
  if (!isMonthly(it.kind)) return it.start_month ? MES[it.start_month - 1] : 'sem mês';
  return it.start_month === 1 && it.end_month === 12 ? 'o ano todo' : it.start_month === it.end_month ? MES[it.start_month - 1] : `${MES[it.start_month - 1]} a ${MES[it.end_month - 1]}`;
}

/** Cabeçalho da lista filtrada: total do mês (e do tipo escolhido), quanto entra e quanto sobra. */
function monthSummary(p, month, items) {
  const m = p.months[month - 1];
  const name = MONTHS[month - 1];
  const total = items.reduce((s, x) => s + itemInMonth(x, month), 0);
  const done = items.reduce((s, x) => s + doneInMonth(x, month), 0);
  const paidCount = items.filter((x) => isPaid(x, month)).length;
  const fact = (label, value, cls = '') => h('div', {}, h('span', {}, label), h('strong', { class: `num ${cls}` }, value));
  return h('section', { class: 'card pl-month' },
    h('h2', {}, `${ui.kind ? `${kindLabel(ui.kind)} em` : 'Despesas previstas em'} ${name} de ${p.year}`),
    h('div', { class: 'hm-big' }, amount(total)),
    h('p', { class: 'muted small' }, `${items.length === 1 ? '1 despesa' : `${items.length} despesas`} · ${paidCount} ${paidCount === 1 ? 'paga' : 'pagas'}${ui.kind ? ` · ${brl(m.planned)} no mês, somando todos os tipos` : ''}`),
    total ? paidLine(done, total) : null,
    h('div', { class: 'pl-facts two' }, fact('Deve entrar', brl(m.income)), fact(m.left < 0 ? 'Falta no mês' : 'Sobra no mês', brl(Math.abs(m.left)), m.left < 0 ? 'neg' : 'pos')),
    p.undated.length ? h('p', { class: 'hint' }, `${p.undated.length === 1 ? '1 compra sem mês definido não aparece' : `${p.undated.length} compras sem mês definido não aparecem`} aqui. Veja em "O ano todo".`) : null);
}

function prioridades(p, edit) {
  const month = ui.fmonth;
  const monthSel = select('fmonth', monthOpts('O ano todo'), String(month ?? ''));
  monthSel.addEventListener('change', () => { ui.fmonth = Number(monthSel.value) || null; renderPlanning(); });
  const shown = (x) => (!ui.kind || x.kind === ui.kind) && (!month || activeInMonth(x, month));
  const value = (x) => (month ? itemInMonth(x, month) : itemYear(x));
  const kindSel = select('fkind', [{ value: '', label: 'Todos os tipos' }, ...KINDS], ui.kind);
  kindSel.addEventListener('change', () => { ui.kind = kindSel.value; renderPlanning(); });
  if (!p.byTap.length) return card(null, {}, emptyState('layers', 'Nenhuma prioridade ainda', 'Crie um grupo para cada nível, do que não pode faltar até o supérfluo.', edit ? h('button', { class: 'btn', type: 'button', onclick: () => tapDialog() }, 'Nova prioridade') : null));
  const swap = async (a, b) => {
    const order = p.byTap.map((x) => x.tap);
    [order[a], order[b]] = [order[b], order[a]];
    if (await run(null, async () => {
      for (const [i, t] of order.entries()) if (t.position !== i) await q(sb.from('plan_taps').update({ position: i }).eq('id', t.id).select('id').single());
    }, 'Ordem alterada.')) await reload();
  };
  return h('div', { class: 'grid pl-taps' }, h('div', { class: 'pl-filter' }, field('Mês', monthSel), field('Tipo', kindSel)),
  month ? null : h('p', { class: 'hint' }, 'Escolha um mês para marcar as despesas mensais já pagas.'),
  month ? monthSummary(p, month, p.items.filter(shown)) : null,
  month && !p.items.some(shown) ? card(null, {}, emptyState('layers', `Nada previsto em ${MONTHS[month - 1]}`, 'Nenhuma despesa do plano cai neste mês com esse filtro.')) : null,
  ...p.byTap.map((t, i) => {
    const items = t.items.filter(shown).sort((a, b) => value(b) - value(a) || a.name.localeCompare(b.name, 'pt-BR'));
    if (month && !items.length) return null;
    const sum = items.reduce((s, x) => s + value(x), 0);
    const inUse = plan().items.some((x) => x.tap_id === t.tap.id);
    return h('section', { class: 'card pl-tap', style: { '--c': t.tap.color ?? 'var(--muted-mark)' } },
      h('header', { class: 'card-head' }, h('div', {}, h('h2', {}, t.tap.name), t.tap.hint ? h('p', { class: 'card-sub' }, t.tap.hint) : null),
        edit ? menuButton([
          { label: 'Nova despesa aqui', icon: 'plus', onclick: () => itemDialog(null, t.tap.id) }, { label: 'Editar prioridade', icon: 'pencil', onclick: () => tapDialog(t.tap) },
          i && !month ? { label: 'Subir', icon: 'arrow_out', onclick: () => swap(i, i - 1) } : null, i < p.byTap.length - 1 && !month ? { label: 'Descer', icon: 'arrow_in', onclick: () => swap(i, i + 1) } : null,
          { label: 'Excluir', icon: 'trash', danger: true, onclick: () => (inUse ? toast('Mova ou exclua as despesas desta prioridade antes.', true) : remove('plan_taps', t.tap.id, `Excluir a prioridade "${t.tap.name}"?`)) },
        ]) : null),
      month ? h('div', { class: 'pl-tap-total' }, h('strong', { class: 'num' }, brl(sum)), h('span', { class: 'muted small' }, `em ${MONTHS[month - 1]} · ${pctText(p.months[month - 1].planned ? sum / p.months[month - 1].planned : 0)} do mês · ${brl(items.reduce((s, x) => s + doneInMonth(x, month), 0))} já pagos`))
        : h('div', { class: 'pl-tap-total' }, h('strong', { class: 'num' }, brl(t.total)), h('span', { class: 'muted small' }, `no ano · ${pctText(t.share)} do plano · ${t.items.length} despesa(s) · ${brl(t.done)} já pagos`)),
      progress(month ? (sum ? items.reduce((s, x) => s + doneInMonth(x, month), 0) / sum : 0) : t.total ? t.done / t.total : 0, 'ok', t.tap.color),
      h('details', { class: 'pos-more', open: !!ui.kind || !!month || ui.open.has(t.tap.id), ontoggle: (ev) => { if (!month && !ui.kind) ui.open[ev.target.open ? 'add' : 'delete'](t.tap.id); } }, h('summary', {}, month ? `${items.length} despesa(s) no mês` : `Ver ${items.length} despesa(s)`),
        h('ul', { class: 'mv-list' }, ...items.map((it) => {
          const inner = [h('span', { class: 'mv-main' }, h('span', { class: 'mv-desc' }, h('span', { class: 'ell' }, it.name), !isMonthly(it.kind) && it.status === 'partial' ? h('span', { class: 'tag' }, PAID.partial) : null),
            h('span', { class: 'mv-meta' }, `${kindLabel(it.kind)} · ${when(it)}${!month && isMonthly(it.kind) && it.amount_cents ? ` · ${brl(Number(it.amount_cents))} por mês` : ''}${!month && isMonthly(it.kind) && paidMonths(it).length ? ` · ${paidMonths(it).length} de ${it.end_month - it.start_month + 1} meses pagos` : ''}`)),
          h('span', { class: 'mv-val num' }, it.amount_cents ? brl(value(it)) : 'sem valor')];
          // Gasto mensal só tem check com um mês escolhido: cada mês é pago separado.
          const canCheck = month || !isMonthly(it.kind);
          const paid = canCheck ? isPaid(it, month) : itemDone(it) > 0 && itemDone(it) === itemYear(it);
          const check = canCheck ? h('label', { class: 'pl-check', title: 'Já foi pago' }, h('input', { type: 'checkbox', checked: paid, disabled: !edit, 'data-id': it.id,
            'aria-label': `${it.name}: já foi pago`, onchange: (ev) => togglePaid(it, month, ev.target.checked) })) : null;
          return edit ? h('li', { class: `pl-item${paid ? ' paid' : ''}` }, check, h('button', { type: 'button', class: 'mv tap', title: it.note ?? 'Editar', onclick: () => itemDialog(it) }, ...inner),
            menuButton([{ label: 'Editar', icon: 'pencil', onclick: () => itemDialog(it) }, { label: 'Excluir', icon: 'trash', danger: true, onclick: () => remove('plan_items', it.id, `Excluir "${it.name}" do plano?`) }]))
            : h('li', { class: `pl-item${paid ? ' paid' : ''}` }, check, h('div', { class: 'mv' }, ...inner));
        }))));
  }));
}

function receitas(p, edit) {
  if (!p.incomes.length) return card(null, {}, emptyState('arrow_in', 'Nenhuma receita prevista', 'Informe quanto deve entrar em cada mês para saber se o plano cabe.', edit ? h('button', { class: 'btn', type: 'button', onclick: () => incomeDialog() }, 'Nova receita') : null));
  return card(`Receitas previstas em ${p.year}: ${brl(p.income)}`, { sub: 'Só para o plano. Não altera as receitas fixas do app.' }, h('ul', { class: 'mv-list' }, ...p.incomes.map((inc) => {
    const v = inc.month_cents.map(Number);
    const months = v.map((x, i) => (x ? i : -1)).filter((i) => i >= 0);
    const meta = !months.length ? 'sem valores' : months.length === 12 && v.every((x) => x === v[0]) ? `${brl(v[0])} por mês` : months.map((i) => `${MES[i]} ${brl(v[i])}`).join(' · ');
    const inner = [h('span', { class: 'mv-main' }, h('span', { class: 'mv-desc' }, inc.name), h('span', { class: 'mv-meta' }, meta)), h('span', { class: 'mv-val num' }, brl(v.reduce((s, x) => s + x, 0)))];
    return edit ? h('li', { class: 'pl-item' }, h('button', { type: 'button', class: 'mv tap', onclick: () => incomeDialog(inc) }, ...inner),
      menuButton([{ label: 'Editar', icon: 'pencil', onclick: () => incomeDialog(inc) }, { label: 'Excluir', icon: 'trash', danger: true, onclick: () => remove('plan_incomes', inc.id, `Excluir a receita "${inc.name}" do plano?`) }])) : h('li', { class: 'mv' }, ...inner);
  })));
}

export async function renderPlanning() {
  const edit = canEdit('orcamento');
  const today = localToday();
  const thisYear = Number(today.slice(0, 4));
  const years = [...new Set([thisYear, thisYear + 1, ...plan().items.map((i) => i.year), ...plan().incomes.map((i) => i.year)])].sort();
  if (!ui.year) ui.year = years.find((y) => y >= thisYear && plan().items.some((i) => i.year === y)) ?? thisYear;
  if (!ui.month) ui.month = ui.year === thisYear ? Number(today.slice(5, 7)) : 1;
  const view = VIEWS.find((v) => v[0] === routeParams().get('v'))?.[0] ?? 'resumo';
  const p = planYear(plan(), ui.year);
  const yearSel = select('year', years.map((y) => ({ value: String(y), label: `Plano de ${y}` })), String(ui.year));
  yearSel.setAttribute('aria-label', 'Ano do plano');
  yearSel.addEventListener('change', () => {
    ui.year = Number(yearSel.value);
    ui.month = ui.year === thisYear ? Number(today.slice(5, 7)) : 1;
    renderPlanning();
  });
  const action = !edit ? [] : view === 'receitas' ? [['Nova receita', () => incomeDialog(), 'btn']] : [['Nova prioridade', () => tapDialog(), 'btn ghost'], ['Nova despesa', () => itemDialog(), 'btn']];
  page('Plano do ano', {
    subtitle: 'Só plano: não mexe no saldo nem nos lançamentos',
    actions: action.map(([label, fn, cls]) => h('button', { type: 'button', class: cls, onclick: fn }, icon('plus', 18), h('span', {}, label))),
  },
  h('div', { class: 'pl-top' }, h('nav', { class: 'dt-tabs', 'aria-label': 'Planejamento' }, ...VIEWS.map(([k, label]) => h('a', { href: `#/planejamento?v=${k}`, 'aria-current': k === view ? 'page' : null }, label))), yearSel),
  view === 'resumo' ? (p.items.length || p.incomes.length ? resumo(p) : card(null, {}, emptyState('layers', `Nenhum plano para ${ui.year}`, 'Crie as prioridades, cadastre as despesas previstas e quanto deve entrar.')))
    : view === 'prioridades' ? prioridades(p, edit) : receitas(p, edit));
}
