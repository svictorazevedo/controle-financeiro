// Leitura simples de uma frase de lançamento, SEM IA (plano B quando a IA não está configurada ou falha).
// Tira o valor, o tipo (entrada/despesa) e a data; o resto vira a descrição para o usuário revisar.
import { addDays } from './finance.js';

const INCOME = /\b(recebi|ganhei|entrou|entrada|caiu|depositaram|me pagaram|salário|salario|reembolso)\b/i;
const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/** "1.234,56" / "1234.56" / "50" / "50 e 90" -> centavos */
function amountFrom(text) {
  const t = text.replace(/r\$\s*/gi, '');
  const m = t.match(/(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?:\s*(?:reais|real|conto|contos|pila))?(?:\s*e\s*(\d{1,2})\s*(?:centavos)?)?/i);
  if (!m) return null;
  let n = m[1];
  if (/\.\d{3}/.test(n)) n = n.replace(/\./g, '');
  n = n.replace(',', '.');
  let cents = Math.round(Number(n) * 100);
  if (m[2] && !n.includes('.')) cents += Number(m[2].padEnd(2, '0').slice(0, 2));
  return cents > 0 ? { cents, match: m[0] } : null;
}

function dateFrom(text, today) {
  const t = text.toLowerCase();
  if (/\banteontem\b/.test(t)) return { date: addDays(today, -2), match: /anteontem/i };
  if (/\bontem\b/.test(t)) return { date: addDays(today, -1), match: /ontem/i };
  if (/\bhoje\b/.test(t)) return { date: today, match: /hoje/i };
  const dm = t.match(/\bdia (\d{1,2})(?:\/(\d{1,2}))?\b/);
  if (dm) {
    const d = Number(dm[1]);
    const m = dm[2] ? Number(dm[2]) : Number(today.slice(5, 7));
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
      const date = `${today.slice(0, 4)}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (!Number.isNaN(Date.parse(`${date}T12:00:00Z`))) return { date, match: /dia \d{1,2}(?:\/\d{1,2})?/i };
    }
  }
  const wd = WEEKDAYS.findIndex((w) => t.includes(w));
  if (wd >= 0) {
    const cur = new Date(`${today}T12:00:00Z`).getUTCDay();
    const back = (cur - wd + 7) % 7 || 7;
    return { date: addDays(today, -back), match: new RegExp(`(na |no |)(última |ultimo |último |passad[oa] |)${WEEKDAYS[wd]}(-feira)?( passad[oa])?`, 'i') };
  }
  return { date: today, match: null };
}

/** Forma de pagamento dita na frase. Só responde quando há UMA forma citada; senão null (a pessoa escolhe). */
const PAY_WORDS = [
  ['pix', /\b(?:(?:no|via|por|em|com|pelo)\s+(?:o\s+)?)?pix\b/i],
  ['debit', /\b(?:(?:no|via|por|em|com)\s+(?:o\s+)?)?(?:cart[ãa]o\s+(?:de|no)\s+)?d[ée]bito\b/i],
  ['credit', /\b(?:(?:no|em|com)\s+(?:o\s+)?)?cart[ãa]o\s+de\s+cr[ée]dito\b|\bno\s+cr[ée]dito\b/i],
  ['cash', /\b(?:em|com|no)\s+dinheiro\b/i],
  ['boleto', /\b(?:no|via|por|em|com|pelo)\s+boleto\b/i],
];
export function paymentFrom(text) {
  const hits = PAY_WORDS.map(([method, re]) => ({ method, match: String(text || '').match(re)?.[0] })).filter((x) => x.match);
  return hits.length === 1 ? hits[0] : null;
}

/**
 * Acerta forma de pagamento e conta de um item que veio da IA e diz o que ficou faltando.
 * accounts: contas ativas. Devolve o item com payment_method/account_id coerentes entre si.
 */
export function completePayment(item, said, accounts) {
  const acc = accounts.find((a) => a.id === item.account_id) ?? null;
  if (item.type === 'income') return { ...item, payment_method: null, account_id: acc?.id ?? null };
  let method = item.payment_method ?? paymentFrom(said)?.method ?? null;
  let account = acc;
  const cards = accounts.filter((a) => a.kind === 'credit');
  if (!method && acc?.kind === 'credit') method = 'credit';
  if (!method && acc?.kind === 'wallet') method = 'cash';
  if (method === 'credit' && acc?.kind !== 'credit') {
    account = !acc && cards.length === 1 ? cards[0] : null;    // um cartão só: é ele; senão, pergunta qual
    if (!account) method = null;
  } else if (method && method !== 'credit' && acc?.kind === 'credit') account = null;   // Pix não sai do cartão
  return { ...item, payment_method: method, account_id: account?.id ?? null };
}
/** O que falta para o lançamento entrar no saldo certo: { method, account }. */
export const missingPayment = (it) => ({ method: it.type === 'expense' && !it.payment_method, account: !it.account_id });

export function quickParse(text, today) {
  const raw = String(text || '').trim();
  const type = INCOME.test(raw) ? 'income' : 'expense';
  const amount = amountFrom(raw);
  const when = dateFrom(raw, today);
  const paid = type === 'expense' ? paymentFrom(raw) : null;
  let desc = raw.replace(/r\$\s*/gi, '');
  if (amount) desc = desc.replace(amount.match, ' ');
  if (when.match) desc = desc.replace(when.match, ' ');
  if (paid) desc = desc.replace(paid.match, ' ');
  desc = desc
    .replace(/\b(gastei|paguei|comprei|recebi|ganhei|entrou|caiu|saiu|foi|de|do|da|no|na|com|em|um|uma|reais|real)\b/gi, ' ')
    .replace(/[.,;]+/g, ' ').replace(/\s+/g, ' ').trim();
  desc = desc ? desc.charAt(0).toUpperCase() + desc.slice(1) : (type === 'income' ? 'Receita' : 'Despesa');
  return { type, amount_cents: amount?.cents ?? null, description: desc.slice(0, 120), date: when.date, payment_method: paid?.method ?? null };
}
