// Dias úteis no Brasil (funções puras, testadas em tests/cycle.test.mjs). Datas 'AAAA-MM-DD'.
//
// Feriados considerados (dias sem expediente bancário):
//  - nacionais fixos: 01/01, 21/04, 01/05, 07/09, 12/10, 02/11, 15/11, 20/11 (desde 2024), 25/12;
//  - móveis: Carnaval (segunda e terça), Sexta-feira Santa e Corpus Christi;
//  - Cuiabá-MT: 08/04 (aniversário da cidade);
//  - 31/12: os bancos não abrem ao público.
// Se o salário cair num dia diferente em algum mês, a pessoa lança a renda daquele mês à mão.

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const utc = (date) => new Date(`${date}T12:00:00Z`);

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher). */
export function easter(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${pad(month)}-${pad(day)}`;
}

const cache = new Map();
/** Conjunto de feriados do ano. */
export function holidays(year) {
  if (cache.has(year)) return cache.get(year);
  const fixed = ['01-01', '04-08', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '12-25', '12-31'];
  if (year >= 2024) fixed.push('11-20');
  const set = new Set(fixed.map((md) => `${year}-${md}`));
  const e = utc(easter(year));
  for (const off of [-48, -47, -2, 60]) {   // Carnaval (seg, ter), Sexta-feira Santa, Corpus Christi
    const d = new Date(e);
    d.setUTCDate(d.getUTCDate() + off);
    set.add(iso(d));
  }
  cache.set(year, set);
  return set;
}

export function isBusinessDay(date) {
  const wd = utc(date).getUTCDay();
  return wd !== 0 && wd !== 6 && !holidays(Number(date.slice(0, 4))).has(date);
}

function step(date, n) {
  const d = utc(date);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}

/** O próprio dia, se for útil; senão o próximo dia útil (vencimento que cai no fim de semana). */
export function nextBusinessDay(date) {
  let d = date;
  while (!isBusinessDay(d)) d = step(d, 1);
  return d;
}

/** Último dia útil do mês 'AAAA-MM'. */
export function lastBusinessDay(month) {
  const [y, m] = month.split('-').map(Number);
  let d = iso(new Date(Date.UTC(y, m, 0, 12)));
  while (!isBusinessDay(d)) d = step(d, -1);
  return d;
}
