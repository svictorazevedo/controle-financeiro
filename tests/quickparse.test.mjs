import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quickParse, paymentFrom, completePayment, missingPayment } from '../js/quickparse.js';

const today = '2026-11-21';   // sábado

test('saída simples com valor e data relativa', () => {
  const r = quickParse('Gastei 52,90 no mercado ontem', today);
  assert.equal(r.type, 'expense');
  assert.equal(r.amount_cents, 5290);
  assert.equal(r.date, '2026-11-20');
  assert.equal(r.description, 'Mercado');
});

test('entrada, milhar com ponto e "R$"', () => {
  const r = quickParse('recebi R$ 1.800 do freela', today);
  assert.equal(r.type, 'income');
  assert.equal(r.amount_cents, 180000);
  assert.equal(r.date, today);
  assert.equal(r.description, 'Freela');
});

test('"52 e 90" vira 52,90; "dia 3"; dia da semana', () => {
  assert.equal(quickParse('paguei 52 e 90 de farmácia', today).amount_cents, 5290);
  assert.equal(quickParse('uber 23 reais dia 3', today).date, '2026-11-03');
  assert.equal(quickParse('almoço 40 na quarta', today).date, '2026-11-18');
});

test('sem valor: deixa em branco para o usuário preencher', () => {
  const r = quickParse('comprei pão', today);
  assert.equal(r.amount_cents, null);
  assert.equal(r.description, 'Pão');
});

test('forma de pagamento dita na frase', () => {
  const r = quickParse('gastei 30 reais em refrigerante no pix', today);
  assert.equal(r.payment_method, 'pix');
  assert.equal(r.description, 'Refrigerante');
  assert.equal(paymentFrom('50 no cartão de débito')?.method, 'debit');
  assert.equal(paymentFrom('50 no cartão de crédito')?.method, 'credit');
  assert.equal(paymentFrom('paguei em dinheiro')?.method, 'cash');
  assert.equal(paymentFrom('20 no pix e 30 em dinheiro'), null);   // duas formas: não adivinha
  assert.equal(paymentFrom('gastei 50 no mercado'), null);
  assert.equal(quickParse('recebi 100 no pix', today).payment_method, null);
});

test('item da IA: forma e conta coerentes, e o que falta', () => {
  const mp = { id: 'mp', kind: 'checking' };
  const nu = { id: 'nu', kind: 'credit' };
  const accs = [mp, nu];
  const it = { type: 'expense', account_id: null, payment_method: null };
  const pix = completePayment(it, 'gastei 30 no pix', accs);
  assert.equal(pix.payment_method, 'pix');
  assert.deepEqual(missingPayment(pix), { method: false, account: true });
  assert.equal(completePayment({ ...it, account_id: 'nu' }, '', accs).payment_method, 'credit');
  assert.equal(completePayment({ ...it, payment_method: 'credit' }, '', accs).account_id, 'nu');
  assert.equal(completePayment({ ...it, payment_method: 'credit' }, '', [...accs, { id: 'x', kind: 'credit' }]).payment_method, null);
  assert.equal(completePayment({ ...it, payment_method: 'pix', account_id: 'nu' }, '', accs).account_id, null);
  assert.deepEqual(missingPayment(completePayment({ ...it, payment_method: 'pix', account_id: 'mp' }, '', accs)), { method: false, account: false });
  assert.deepEqual(missingPayment(completePayment({ type: 'income', account_id: 'mp' }, 'recebi no pix', accs)), { method: false, account: false });
});
