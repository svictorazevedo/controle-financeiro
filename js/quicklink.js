// Endereço de lançamento rápido (#/lancar), chamado pelo Toque Atrás do iPhone, pelo Botão de Ação,
// pelos atalhos do ícone no Android ou por um favorito. Só ABRE o formulário preenchido: nada é salvo sozinho.
//   #/lancar                      despesa em branco
//   #/lancar?tipo=receita         também: despesa, transferencia, voz
//   #/lancar?texto=50 no mercado  frase falada ou digitada; vira valor, descrição e data para revisar
import { quickParse } from './quickparse.js';

const KINDS = { despesa: 'expense', receita: 'income', transferencia: 'transfer', voz: 'voice' };

export function parseQuickLink(hash, today) {
  const params = new URLSearchParams(String(hash).split('?').slice(1).join('?'));
  const asked = KINDS[(params.get('tipo') ?? '').toLowerCase()] ?? null;
  const text = (params.get('texto') ?? '').trim().slice(0, 300);
  if (!text || asked === 'transfer' || asked === 'voice') return { kind: asked ?? 'expense', guess: null };
  const guess = quickParse(text, today);
  if (asked) guess.type = asked;
  return { kind: guess.type, guess };
}
