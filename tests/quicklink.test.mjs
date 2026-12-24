import test from 'node:test';
import assert from 'node:assert/strict';
import { parseQuickLink } from '../js/quicklink.js';

const T = '2026-12-24';
test('lançamento rápido: tipo do formulário', () => {
  assert.deepEqual(parseQuickLink('#/lancar', T), { kind: 'expense', guess: null });
  assert.equal(parseQuickLink('#/lancar?tipo=receita', T).kind, 'income');
  assert.equal(parseQuickLink('#/lancar?tipo=transferencia', T).kind, 'transfer');
  assert.equal(parseQuickLink('#/lancar?tipo=voz', T).kind, 'voice');
  assert.equal(parseQuickLink('#/lancar?tipo=apagar', T).kind, 'expense');
});
test('lançamento rápido: frase vira valor, descrição e data', () => {
  const a = parseQuickLink(`#/lancar?texto=${encodeURIComponent('gastei 50,90 no mercado ontem')}`, T);
  assert.equal(a.kind, 'expense');
  assert.equal(a.guess.amount_cents, 5090);
  assert.equal(a.guess.description, 'Mercado');
  assert.equal(a.guess.date, '2026-12-23');
  assert.equal(parseQuickLink('#/lancar?texto=recebi 100 do Hygor', T).kind, 'income');
  assert.equal(parseQuickLink('#/lancar?tipo=receita&texto=100 freela', T).guess.type, 'income');
});
