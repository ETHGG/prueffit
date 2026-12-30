// Lab "Systemhaus" (since 2.24): trade calculation, utility analysis and break-even of a small IT company.
// Contract: docs/WERKSTATT.md. Pure functions, no DOM access.
// All amounts are integer cents and all percentages integer hundredths (2,5 % = 250), so every step of the
// schema is rounded commercially to the cent exactly as in js/generator.js. Actions carry the shown value (12.5).
//
// `facts` = what is agreed on paper, per field [lowest, highest] (null = open). The sheet shows what the learner
// calculates; what really happens to the money is always calculated from the facts with the right method.

import { createSeededRandom } from '../questions.js';
import { int, pick, shuffle, de } from '../generator.js';

export { de };

// ---------------------------------------------------------------- numbers

/** Commercial rounding of a / b for integers (half away from zero), without binary fractions. */
export function divRound(a, b) {
  if (b < 0) return divRound(-a, -b);
  if (a < 0) return -divRound(-a, b);
  const rest = a % b;
  return (a - rest) / b + (rest * 2 >= b ? 1 : 0);
}

const upToTwo = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
const minus = (text) => text.replace('-', '−');
/** 118153 → "1.181,53 €"; `+ 0` turns −0 into 0. */
export const eur = (cents) => `${minus(de((cents + 0) / 100, 2))}\u00a0€`;
/** 250 → "2,5 %" */
export const pct = (p) => `${minus(upToTwo.format((p + 0) / 100))}\u00a0%`;
const points = (n) => de(n / 100, 2);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const inRange = (value, [lo, hi]) => (lo === null || value >= lo) && (hi === null || value <= hi);
const clamp = (value, range) => (range ? Math.min(range[1] ?? Infinity, Math.max(range[0] ?? -Infinity, value)) : value);
/** Shown number → integer hundredths inside [min, max], or null. */
function toHundredths(value, [min, max], whole) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1e9) return null;
  const n = whole ? Math.round(value) : Math.round(Math.round(value * 1e6) / 1e4);
  return n >= min && n <= max ? n : null;
}
/** Draws variants until one fits; every generator is tested with many seeds. */
function until(make, fits) {
  for (let i = 0; i < 5000; i += 1) {
    const x = make();
    if (fits(x)) return x;
  }
  throw new Error('no variant found');
}

/** "1 Vertrag", "2 Verträge"; `many` as the sentence needs it ("Verträgen"). */
export const contracts = (n, many = 'Verträge') => `${de(n)} ${n === 1 ? 'Vertrag' : many}`;
export const days = (n, many = 'Tage') => `${n} ${n === 1 ? 'Tag' : many}`;
const listed = (names) => names.join(', ').replace(/, (?=[^,]*$)/, ' und ');
/** Fixed costs ÷ divisor, commercially rounded to two decimals. */
export const quotient = (fix, divisor) => de(divRound(fix * 100, divisor) / 100, 2);

// ---------------------------------------------------------------- calculation schema

/** Price rows from top to bottom; names as in the notes. */
export const PRICES = ['list', 'ziel', 'bar', 'ep', 'sk', 'bvp', 'zvp', 'lvp'];
export const STEPS = [
  { id: 'rabatt', from: 'list', to: 'ziel', sign: -1 },
  { id: 'skonto', from: 'ziel', to: 'bar', sign: -1 },
  { id: 'bezug', from: 'bar', to: 'ep', sign: 1 },
  { id: 'hk', from: 'ep', to: 'sk', sign: 1 },
  { id: 'gewinn', from: 'sk', to: 'bvp', sign: 1 },
  { id: 'kskonto', from: 'bvp', to: 'zvp', sign: 1 },
  { id: 'krabatt', from: 'zvp', to: 'lvp', sign: 1 },
];
export const NAMES = {
  list: 'Listeneinkaufspreis', rabatt: 'Lieferrabatt', ziel: 'Zieleinkaufspreis', skonto: 'Lieferskonto', bar: 'Bareinkaufspreis',
  bezug: 'Bezugskosten', ep: 'Bezugspreis', hk: 'Handlungskosten', sk: 'Selbstkosten', gewinn: 'Gewinn', bvp: 'Barverkaufspreis',
  kskonto: 'Kundenskonto', zvp: 'Zielverkaufspreis', krabatt: 'Kundenrabatt', lvp: 'Listenverkaufspreis', vk: 'Listenverkaufspreis',
};
export const DIRS = ['vor', 'rueck', 'diff'];
export const HOWS = ['vom', 'im', 'auf'];

const RIGHT = {
  down: { rabatt: ['list', 'vom'], skonto: ['ziel', 'vom'], hk: ['ep', 'vom'], gewinn: ['sk', 'vom'], kskonto: ['bvp', 'im'], krabatt: ['zvp', 'im'] },
  up: { rabatt: ['ziel', 'im'], skonto: ['bar', 'im'], hk: ['sk', 'auf'], gewinn: ['bvp', 'auf'], kskonto: ['zvp', 'vom'], krabatt: ['lvp', 'vom'] },
};
const upwards = (dir, id) => dir === 'rueck' || (dir === 'diff' && (id === 'kskonto' || id === 'krabatt'));
const stepById = (id) => STEPS.find((s) => s.id === id) ?? null;

/** Right way of calculating every percentage row for a direction: { row: { base, how } }. */
export function rightMethods(dir) {
  const out = {};
  for (const { id } of STEPS) {
    if (id === 'bezug' || (id === 'gewinn' && dir === 'diff')) continue;
    const [base, how] = RIGHT[upwards(dir, id) ? 'up' : 'down'][id];
    out[id] = { base, how };
  }
  return out;
}

/** Prices that are already known when row `id` is calculated (possible bases). */
export function basesFor(dir, id) {
  const step = stepById(id);
  if (!step || !rightMethods(dir)[id]) return [];
  return upwards(dir, id) ? PRICES.slice(PRICES.indexOf(step.to)) : PRICES.slice(0, PRICES.indexOf(step.from) + 1);
}

/** Amount of a percentage row: vom Hundert (base = 100 %), im Hundert (base = 100 % − p), auf Hundert (base = 100 % + p). */
export function percentAmount(base, p, how) {
  if (how === 'im') return divRound(base * 10000, 10000 - p) - base;
  if (how === 'auf') return base - divRound(base * 10000, 10000 + p);
  return divRound(base * p, 10000);
}

/** The whole schema: prices and amounts in cents; `gewinnPct` = profit in % of the Selbstkosten (null if there are none). */
export function calculate({ dir, v, m }) {
  const r = {};
  const amount = (id) => (id === 'bezug' ? v.bezug : percentAmount(r[m[id].base], v[id], m[id].how));
  const down = ({ id, from, to, sign }) => { r[id] = amount(id); r[to] = r[from] + sign * r[id]; };
  const up = ({ id, from, to, sign }) => { r[id] = amount(id); r[from] = r[to] - sign * r[id]; };
  if (dir === 'rueck') {
    r.lvp = v.vk;
    [...STEPS].reverse().forEach(up);
  } else {
    r.list = v.list;
    STEPS.slice(0, 4).forEach(down);
    if (dir === 'vor') STEPS.slice(4).forEach(down);
    else {
      r.lvp = v.vk;
      STEPS.slice(5).reverse().forEach(up);
      r.gewinn = r.bvp - r.sk;
    }
  }
  r.gewinnPct = r.sk > 0 ? divRound(r.gewinn * 10000, r.sk) : null;
  return r;
}

const VALUES = ['list', 'rabatt', 'skonto', 'bezug', 'hk', 'gewinn', 'kskonto', 'krabatt', 'vk'];
// Below 100 %: "im Hundert" divides by 100 % − p.
const PERCENT_LIMITS = { rabatt: [0, 5000, 100], skonto: [0, 1000, 50], hk: [0, 9900, 100], gewinn: [0, 5000, 100], kskonto: [0, 1000, 50], krabatt: [0, 5000, 100] };
const sheet = (dir, v) => ({ dir, v, m: rightMethods(dir) });

/** A price below zero: more was taken off than there is. */
const impossible = (r) => PRICES.some((p) => r[p] < 0);

/** Cents by which a purchase price calculated back from the sales price may miss the papers: every step is rounded. */
const ROUNDING = 2;
/** Lowest purchase price anybody delivers for, null if it is open. */
function lowestList({ dir, facts }) {
  if (!facts.list) return null;
  const [lo, hi] = facts.list;
  return dir === 'rueck' && lo === hi ? lo - ROUNDING : lo;
}

/** What happens to the money: costs and discounts as agreed, calculated the right way. */
export function kalkReality(state) {
  const r = calculate(state);
  const v = { ...state.v };
  for (const f of Object.keys(PERCENT_LIMITS)) if (f !== 'gewinn') v[f] = clamp(v[f], state.facts[f]);
  v.bezug = clamp(v.bezug, state.facts.bezug);
  v.list = clamp(r.list, state.facts.list);
  v.vk = r.lvp;
  // A right sheet is what happens; calculating it back from the price could differ by a cent.
  // The planned profit is no cost: a low one does not make the sheet wrong, there is just less left.
  const exact = kalkDeviations(state).every((d) => d.id === 'wert-gewinn') && Math.abs(r.list - v.list) <= ROUNDING;
  const real = exact ? r : calculate(sheet('diff', v));
  const goal = state.facts.gewinn?.[0] ?? 0;
  return {
    exact, income: real.bvp, cost: real.sk, profit: real.gewinn, pct: real.gewinnPct, goal: divRound(real.sk * goal, 10000),
    ok: real.gewinn >= divRound(real.sk * goal, 10000) - 2, // two cents: the price itself is rounded twice
  };
}

/** Fields that differ from the papers. A highest price alone is the customer's business, not a wrong value. */
function wrongValues(state) {
  if (state.scene !== 'kalk') return [];
  const r = calculate(state);
  return VALUES.filter((f) => {
    const fact = state.facts[f];
    if (!fact || (f === 'vk' && fact[0] === null) || (f === 'list' && fact[1] === null && state.dir === 'rueck') || (f === 'gewinn' && (state.short || state.dir === 'diff'))) return false;
    // Backwards the result is the highest price you may pay: an offer below it is fine.
    if (f === 'list') return r.list < lowestList(state) || (state.dir !== 'rueck' && !inRange(r.list, fact));
    return !inRange(f === 'vk' ? r.lvp : state.v[f], fact);
  });
}

// ---------------------------------------------------------------- utility analysis

/** Points 1–10 of all offers for one criterion: best value 10, worst 1, evenly in between, whole points. */
export function scorePoints(raw, less) {
  const best = less ? Math.min(...raw) : Math.max(...raw);
  const worst = less ? Math.max(...raw) : Math.min(...raw);
  return raw.map((x) => (best === worst ? 10 : 1 + divRound(9 * Math.abs(x - worst), Math.abs(best - worst))));
}

const pointsTable = (crit, offers) => crit.map((c, k) => scorePoints(offers.map((o) => o.raw[k]), c.less));
/** `table` only when many weights are tried on the same offers. */
function rank(crit, offers, table = pointsTable(crit, offers)) {
  const totals = offers.map((_, i) => crit.reduce((sum, c, k) => sum + c.w * table[k][i], 0));
  const open = offers.map((o, i) => i).filter((i) => !offers[i].out);
  const top = open.length ? Math.max(...open.map((i) => totals[i])) : null;
  return { points: table, totals, sum: crit.reduce((s, c) => s + c.w, 0), winners: open.filter((i) => totals[i] === top) };
}

/** Utility values in hundredths (755 = 7,55), sum of the weights and the best offers that are still in the race. */
export const utility = (state) => rank(state.crit, state.offers);

/** The evaluation as agreed with the customer: lowest agreed weights, right direction, must-have criterion applied. */
function trueUtility(state) {
  return rank(state.crit.map((c) => ({ ...c, less: c.truth, w: clamp(c.w, c.want) })), state.offers.map((o) => ({ ...o, out: !o.muss })));
}

// ---------------------------------------------------------------- break-even

/** Contracts sold at a price (cents): fixed or falling with the price. */
export function demandAt(state, price = state.price) {
  const d = state.demand;
  return d ? Math.max(0, Math.floor(d.n - (d.per * (price - d.at)) / 100)) : state.menge;
}

/** Break-even plan of the sheet; `be` = null if the contribution margin never covers the fixed costs. */
export function breakEven(state) {
  const sum = (kind) => state.items.reduce((s, i) => s + (i.kind === kind ? i.v : 0), 0);
  const variable = sum('var');
  const fix = sum('fix');
  const db = state.price - variable;
  const divisor = state.teiler === 'preis' ? state.price : db;
  const be = divisor <= 0 ? null : (state.runden === 'ab' ? Math.floor(fix / divisor) : Math.ceil(fix / divisor));
  const menge = demandAt(state);
  const extra = (state.extras ?? []).reduce((s, x) => s + (x.on ? x.n * (x.price - variable) : 0), 0);
  return { variable, fix, db, be, menge, revenue: menge * state.price, cost: menge * variable + fix, extra, result: menge * db - fix + extra };
}

/** The same plan with the costs and the price as agreed on paper. */
export function realPlan(state) {
  return breakEven({
    ...state, teiler: 'db', runden: 'auf', price: clamp(state.price, state.facts.price),
    items: state.items.map((i) => ({ ...i, kind: i.truth, v: clamp(i.v, i.fact) })),
    menge: clamp(state.menge, state.facts.menge),
  });
}

const usedCapacity = (state) => demandAt(state) + (state.extras ?? []).reduce((s, x) => s + (x.on ? x.n : 0), 0);

// ---------------------------------------------------------------- what differs from the right way

const METHOD_WHY = {
  rabatt: 'Der Lieferant zieht seinen Rabatt vom Listeneinkaufspreis ab. Der Listeneinkaufspreis ist also 100\u00a0%.',
  skonto: 'Skonto gibt es auf den Betrag, der wirklich auf der Rechnung steht. Das ist der Zieleinkaufspreis, der Rabatt ist da schon weg.',
  hk: 'Der Zuschlag für Miete, Löhne und Verwaltung bezieht sich auf den Bezugspreis. Der Bezugspreis ist 100\u00a0%.',
  gewinn: 'Der Gewinn wird auf die Selbstkosten geplant. Die Selbstkosten sind 100\u00a0%.',
  kskonto: 'Der Kunde zieht sein Skonto später vom Zielverkaufspreis ab. Der Zielverkaufspreis ist 100\u00a0%, der Barverkaufspreis nur der Rest.',
  krabatt: 'Der Kunde zieht seinen Rabatt später vom Listenverkaufspreis ab. Der Listenverkaufspreis ist 100\u00a0%, der Zielverkaufspreis nur der Rest.',
};

function kalkDeviations(state) {
  const source = state.docs.length ? 'in den Unterlagen' : 'im Auftrag'; // the first order has no papers
  const out = wrongValues(state).map((f) => ({
    id: `wert-${f}`, name: NAMES[f],
    text: `${NAMES[f]}: Bei dir steht ein anderer Wert als ${source}.`,
    why: `${source[0].toUpperCase()}${source.slice(1)} steht ${factText(f, state.facts[f])}. ${f === 'gewinn' ? 'Deine Chefin will ihn eingeplant haben, sonst stimmt der Preis nicht, den du ausrechnest.' : 'Was dort vereinbart ist, wird auch so abgerechnet.'}`,
  }));
  const right = rightMethods(state.dir);
  const now = calculate(state);
  for (const id of Object.keys(right)) {
    if (state.m[id].base === right[id].base && state.m[id].how === right[id].how) continue;
    const diff = now[id] - percentAmount(now[right[id].base], state.v[id], right[id].how);
    if (!diff) continue; // same amount to the cent: another way to the same result
    out.push({
      id: `weg-${id}`, name: NAMES[id],
      text: `${NAMES[id]}: Der Betrag ist zu ${diff < 0 ? 'niedrig' : 'hoch'}.`, // not by how much: that would be the result
      why: METHOD_WHY[id],
    });
  }
  return out;
}

function factText(f, [lo, hi]) {
  const show = (x) => (f in PERCENT_LIMITS ? pct(x) : eur(x));
  if (lo === hi) return show(lo);
  if (hi === null) return `mindestens ${show(lo)}`;
  return lo === null ? `höchstens ${show(hi)}` : `${show(lo)} bis ${show(hi)}`;
}

function nutzDeviations(state) {
  const out = [];
  const { sum } = utility(state);
  if (sum !== 100) {
    out.push({
      id: 'summe', text: `Die Gewichte ergeben zusammen ${sum}\u00a0%.`,
      why: 'Die Gewichte teilen die ganze Entscheidung auf. Zusammen müssen es genau 100\u00a0% sein, sonst sind die Nutzwerte zu hoch oder zu niedrig.',
    });
  }
  state.crit.forEach((c, k) => {
    if (c.want && !inRange(c.w, c.want)) {
      const [lo, hi] = c.want;
      out.push({
        id: `gewicht-${k}`, text: `${c.name}: ${c.w}\u00a0% passt nicht zum Gesprächsprotokoll.`,
        why: `Im Protokoll steht ${lo === hi ? `${lo}\u00a0%` : hi === null ? `mindestens ${lo}\u00a0%` : `${lo} bis ${hi}\u00a0%`}. Die Gewichte sagen, was dem Kunden wichtig ist, nicht dir.`,
      });
    }
    if (c.less !== c.truth) {
      out.push({
        id: `richtung-${k}`, text: `${c.name}: Der ${c.truth ? 'größte' : 'kleinste'} Wert bekommt gerade die meisten Punkte.`,
        why: `Bei „${c.name}“ ist ${c.truth ? 'weniger' : 'mehr'} besser. Der beste Wert muss 10 Punkte bekommen.`,
      });
    }
  });
  if (state.muss) {
    state.offers.forEach((o, i) => {
      if (o.out === !o.muss) return;
      out.push({
        id: `muss-${i}`,
        text: o.muss ? `${o.name} ist ausgeschieden, obwohl alles erfüllt ist.` : `${o.name} ist noch im Rennen, obwohl etwas Wichtiges fehlt.`,
        why: `Muss-Kriterium: ${state.muss}. Wer es nicht erfüllt, scheidet vor der Bewertung aus, auch mit dem besten Nutzwert. Alle anderen bleiben drin.`,
      });
    });
  }
  return out;
}

function beDeviations(state) {
  const out = [];
  if (!inRange(state.price, state.facts.price ?? [null, null]) && state.facts.price[0] !== null) {
    out.push({
      id: 'preis', text: 'Preis: Bei dir steht ein anderer Wert als in den Unterlagen.',
      why: state.given.length ? `Kalkuliert wird mit ${eur(state.facts.price[0])}, dem Nettopreis. Die Umsatzsteuer gehört dem Finanzamt.` : `Die laufenden Verträge sind zu ${eur(state.facts.price[0])} abgeschlossen. Diesen Preis kannst du nicht einfach ändern.`,
    });
  }
  if (state.facts.menge && !state.demand && !inRange(state.menge, state.facts.menge)) {
    out.push({ id: 'menge', text: 'Absatzmenge: Bei dir steht eine andere Zahl als in den Unterlagen.', why: `Erwartet werden ${state.facts.menge[0]} Verträge. Mehr Kunden entstehen nicht dadurch, dass man sie einträgt.` });
  }
  state.items.forEach((x, k) => {
    if (x.fact && !inRange(x.v, x.fact)) out.push({ id: `kosten-${k}`, text: `${x.name}: Bei dir steht ein anderer Wert als in den Unterlagen.`, why: `Möglich ist laut Unterlagen: ${factText('list', x.fact)}. Bezahlt wird, was im Vertrag steht.` });
    if (x.kind !== x.truth) {
      out.push({
        id: `art-${k}`, text: `${x.name} steht bei den ${x.kind === 'fix' ? 'fixen' : 'variablen'} Kosten.`,
        why: x.truth === 'var' ? 'Diese Kosten fallen für jeden Vertrag neu an. Sie wachsen mit der Menge und sind deshalb variabel.' : 'Diese Kosten fallen jeden Monat gleich an, egal wie viele Verträge es gibt. Sie sind deshalb fix.',
      });
    }
  });
  if (state.teiler !== 'db') out.push({ id: 'teiler', text: 'Die Gewinnschwelle wird durch den vollen Preis geteilt.', why: 'Vom Preis gehen zuerst die variablen Kosten weg. Nur der Rest, der Deckungsbeitrag, hilft beim Bezahlen der Fixkosten.' });
  if (state.runden !== 'auf') out.push({ id: 'runden', text: 'Die Gewinnschwelle wird abgerundet.', why: 'Halbe Verträge gibt es nicht. Erst der nächste ganze Vertrag deckt alle Kosten, darum wird aufgerundet.' });
  return out;
}

const deviations = (state) => ({ kalk: kalkDeviations, nutz: nutzDeviations, be: beDeviations }[state.scene](state));

// ---------------------------------------------------------------- actions

/** Fields the learner can set, each with [min, max, step] in hundredths (cents); the quantity in pieces. */
export function limits(state, field) {
  if (state.scene === 'kalk') {
    if (!VALUES.includes(field)) return null;
    if ((field === 'list' && state.dir === 'rueck') || (field === 'vk' && state.dir === 'vor') || (field === 'gewinn' && state.dir === 'diff')) return null;
    return PERCENT_LIMITS[field] ?? state.lim[field];
  }
  if (state.scene === 'be') {
    if (field === 'preis') return state.lim.price;
    if (field === 'menge') return state.demand ? null : state.lim.menge;
    const item = /^k[0-9]$/.test(field) ? state.items[Number(field.slice(1))] : null;
    return item ? item.lim : null;
  }
  return null;
}

const changed = (state, part) => ({ ...state, sent: false, ...(state.scene === 'kalk' ? { seen: {} } : {}), ...part });

/**
 * Values for another direction. The purchase and the sales price stay as the papers or the learner set them
 * (`own`); one that was only a result so far starts with the amount on the sheet. The same goes for a profit nobody entered.
 */
function valuesFor(state, dir, m) {
  const r = calculate(state);
  const v = { ...state.v };
  if (!state.own.vk) v.vk = clamp(r.lvp, state.lim.vk);
  // Rounded down, so that the price does not rise by the rounding.
  if (!state.own.gewinn && state.dir === 'diff') v.gewinn = clamp(r.sk > 0 ? Math.floor((r.gewinn * 10000) / r.sk) : 0, PERCENT_LIMITS.gewinn);
  if (!state.own.list && dir !== 'rueck') {
    const list = clamp(r.list, state.lim.list);
    // Calculated forwards again, rounding must not lift the sales price by a cent.
    const way = dir === 'vor' ? m : rightMethods('vor');
    const fits = [0, 1, 2, 3].find((k) => calculate({ dir: 'vor', v: { ...v, list: list - k }, m: way }).lvp <= r.lvp) ?? 0;
    v.list = Math.max(0, list - fits);
  }
  return v;
}

const ACTIONS = {
  /** { field, value } value as shown (12.5) */
  set(state, { field, value }) {
    if (typeof field !== 'string') return state;
    const range = limits(state, field);
    const whole = state.scene === 'be' && field === 'menge';
    const n = range ? toHundredths(value, range, whole) : null;
    if (n === null) return state;
    if (state.scene === 'kalk') return state.v[field] === n ? state : changed(state, { v: { ...state.v, [field]: n }, own: { ...state.own, [field]: true } });
    if (whole) return state.menge === n ? state : changed(state, { menge: n });
    if (field === 'preis') return state.price === n ? state : changed(state, { price: n });
    const k = Number(field.slice(1));
    return state.items[k].v === n ? state : changed(state, { items: state.items.map((x, i) => (i === k ? { ...x, v: n } : x)) });
  },
  /** { row, base, how } way of calculating a percentage row */
  weg(state, { row, base, how }) {
    if (state.scene !== 'kalk' || typeof row !== 'string' || !basesFor(state.dir, row).includes(base) || !HOWS.includes(how)) return state;
    const old = state.m[row];
    return old.base === base && old.how === how ? state : changed(state, { m: { ...state.m, [row]: { base, how } } });
  },
  richtung(state, { dir }) {
    if (state.scene !== 'kalk' || state.fixed || state.short || !DIRS.includes(dir) || dir === state.dir) return state;
    // `ways`: the way of calculating per direction; `seen`: the sheets since the last change, so switching back shows the same one.
    const ways = { ...state.ways, [state.dir]: state.m };
    const seen = { ...state.seen, [state.dir]: { v: state.v, sent: state.sent } };
    const m = ways[dir] ?? rightMethods(dir);
    return { ...state, sent: false, ...(seen[dir] ?? { v: valuesFor(state, dir, m) }), dir, m, ways, seen };
  },
  /** Another supplier: his conditions apply from now on. */
  lieferant(state, { nr }) {
    const s = state.scene === 'kalk' && Number.isInteger(nr) ? state.suppliers?.[nr] : null;
    return !s || nr === state.supplier ? state : changed(state, withSupplier(state, nr));
  },
  gewicht(state, { nr, value }) {
    if (state.scene !== 'nutz' || !Number.isInteger(nr) || !state.crit[nr]) return state;
    const w = toHundredths(value, [0, 100], true);
    return w === null || w === state.crit[nr].w ? state : changed(state, { order: null, crit: state.crit.map((c, k) => (k === nr ? { ...c, w } : c)) });
  },
  punkte(state, { nr, less }) {
    if (state.scene !== 'nutz' || !Number.isInteger(nr) || !state.crit[nr] || typeof less !== 'boolean' || state.crit[nr].less === less) return state;
    return changed(state, { order: null, crit: state.crit.map((c, k) => (k === nr ? { ...c, less } : c)) });
  },
  raus(state, { nr, out }) {
    if (state.scene !== 'nutz' || !state.muss || !Number.isInteger(nr) || !state.offers[nr] || typeof out !== 'boolean' || state.offers[nr].out === out) return state;
    return changed(state, { order: null, offers: state.offers.map((o, i) => (i === nr ? { ...o, out } : o)) });
  },
  zuschlag(state, { nr }) {
    if (state.scene !== 'nutz' || state.flip || !Number.isInteger(nr) || !state.offers[nr] || state.offers[nr].out || state.order === nr) return state;
    return { ...state, order: nr, sent: true };
  },
  art(state, { nr, kind }) {
    if (state.scene !== 'be' || !Number.isInteger(nr) || !state.items[nr] || !['fix', 'var'].includes(kind) || state.items[nr].kind === kind) return state;
    return changed(state, { items: state.items.map((x, i) => (i === nr ? { ...x, kind } : x)) });
  },
  schwelle(state, { teiler, runden }) {
    if (state.scene !== 'be' || !['db', 'preis'].includes(teiler) || !['auf', 'ab'].includes(runden)) return state;
    return state.teiler === teiler && state.runden === runden ? state : changed(state, { teiler, runden });
  },
  extra(state, { nr, on }) {
    if (state.scene !== 'be' || !Number.isInteger(nr) || !state.extras?.[nr] || typeof on !== 'boolean' || state.extras[nr].on === on) return state;
    return changed(state, { extras: state.extras.map((x, i) => (i === nr ? { ...x, on } : x)) });
  },
  /** Hand in the offer or the plan. */
  abgeben(state) {
    return state.scene === 'nutz' || state.sent ? state : { ...state, sent: true };
  },
};

export function apply(state, action) {
  if (!isObject(action) || typeof action.type !== 'string' || !Object.hasOwn(ACTIONS, action.type)) return state;
  return ACTIONS[action.type](state, action);
}

// ---------------------------------------------------------------- outcome of a hand-in

const yes = (text, money = 0) => ({ kind: 'gut', text, money });
const no = (text, money = 0) => ({ kind: 'schlecht', text, money });
/** The boss checks what the customer cannot know: costs, profit and the way it was calculated. */
const boss = (text) => ({ ...no(text), wer: 'Chefin' });
/** Faults are searched: the state has some from the start, and nobody names them. */
const searching = (state) => state.given.length > 0;

/**
 * What the other side says: { kind: 'offen' | 'gut' | 'schlecht', wer, text, money } (money = cents that reach the account).
 * 'gut' only if nothing that was agreed is violated; otherwise the text says what is missing.
 */
export function outcome(state) {
  return { wer: state.wer, ...(state.sent ? { kalk: kalkAnswer, nutz: nutzAnswer, be: beAnswer }[state.scene](state) : { kind: 'offen', text: state.wish, money: 0 }) };
}

const inTime = (state) => state.suppliers.filter((s) => s.tage <= state.tage);
const cheapest = (state) => inTime(state).every((s) => supplierPrice(s) >= supplierPrice(state.suppliers[state.supplier]));

/** As the boss says it: the amount would be a result of the sheet. */
const leastProfit = (state) => `${pct(state.facts.gewinn[0])} der Selbstkosten`;

function kalkAnswer(state) {
  const r = calculate(state);
  const real = kalkReality(state);
  const [, budget] = state.facts.vk;
  if (budget !== null && r.lvp > budget) return no(`Zu teuer! Mehr als ${eur(budget)} zahle ich nicht. Ich kaufe woanders.`);
  if (r.list < (lowestList(state) ?? 0) && state.facts.list) return no('Ihr könnt nicht liefern? Schade, dann frage ich woanders.');
  if (impossible(r)) return no('Ein Preis unter 0\u00a0€? Da stimmt etwas nicht. So unterschreibe ich nichts.');
  for (const f of ['krabatt', 'kskonto']) {
    const fact = state.facts[f];
    if (fact && fact[0] !== null && state.v[f] < fact[0]) return no(`Und mein ${f === 'krabatt' ? 'Rabatt' : 'Skonto'}? Unter ${pct(fact[0])} unterschreibe ich nicht.`);
  }
  if (state.suppliers && state.suppliers[state.supplier].tage > state.tage) return no(`Das dauert mir zu lange. Ich brauche es in höchstens ${days(state.tage, 'Tagen')}.`);
  if (searching(state)) return kalkIsRight(state) ? yes('Abgemacht, ich nehme das Angebot an.', real.profit) : boss('Halt, das geht so nicht raus. Die Kalkulation stimmt noch nicht. Rechne bitte noch einmal nach.');
  if (state.suppliers && !cheapest(state)) return boss('Halt, das geht so nicht raus. Ein anderer Lieferant ist pünktlich und im Bezugspreis günstiger.');
  const wrong = kalkDeviations(state);
  const first = wrong.find((d) => d.id !== 'wert-gewinn');
  if (first) return boss(`Halt, das geht so nicht raus. ${first.text}`);
  if (!real.ok) return boss(real.profit < 0 ? `Halt, das geht so nicht raus. ${real.exact ? `Am Ende fehlen uns ${eur(-real.profit)}.` : 'Wir zahlen dabei drauf.'}` : `Halt, das geht so nicht raus. ${real.exact ? `Nur ${eur(real.profit)} Gewinn?` : 'Am Ende bleibt zu wenig übrig.'} Ich will mindestens ${leastProfit(state)}.`);
  if (wrong.length) return boss(`Halt, das geht so nicht raus. ${wrong[0].text}`);
  return yes('Abgemacht, ich nehme das Angebot an.', real.profit);
}

function nutzAnswer(state) {
  const o = state.offers[state.order];
  if (!o.muss) return no(`Halt! ${state.stop} Den Auftrag müssen wir stoppen.`);
  const wrong = nutzDeviations(state);
  // Weights the learner still has to set: without them nobody can say yet which offer is the right one.
  const weight = state.crit.some((c) => c.want?.[0] !== c.want?.[1]) && wrong.find((d) => /^(summe|gewicht)/.test(d.id));
  const say = (d) => (searching(state) ? 'Rechne bitte noch einmal nach.' : d.text);
  if (weight) return no(`Ob ${o.name} zu uns passt, kann ich so noch nicht sagen. ${say(weight)}`);
  if (!trueUtility(state).winners.includes(state.order)) return no(complaint(state, state.order));
  // No deviation: the sheet is the true evaluation, so its winner has the order.
  if (!wrong.length) return yes(`${o.name} passt zu uns. Gute Wahl!`);
  return no(`${o.name} klingt gut, aber die Auswertung überzeugt mich noch nicht. ${say(wrong[0])}`);
}

function beAnswer(state) {
  const [first] = beDeviations(state);
  if (first && searching(state)) return no('Der Plan stimmt noch nicht. Rechne bitte noch einmal nach.');
  const { result, db } = realPlan(state);
  const [low, cap] = state.facts.price ?? [null, null];
  if (low === null && cap !== null && state.price > cap) return no(`Für ${eur(state.price)} kauft das niemand. Woanders kostet es ${eur(cap)}.`);
  if (state.capacity && usedCapacity(state) > state.capacity) return no('So viel schafft das Team nicht. Die ersten Kunden kündigen.');
  if (first) return no(`So kann ich den Plan nicht freigeben. ${first.text}`);
  if (result < state.target) return no(result < 0 ? `Am Monatsende fehlen ${eur(-result)}.` : `Nur ${eur(result)} im Monat? Das ist mir zu wenig.`, result);
  const loss = (state.extras ?? []).some((x) => x.on && x.price < realPlan(state).variable);
  return yes(`Der Plan geht auf: ${eur(result)} im Monat${db < 0 ? ', aber jeder Vertrag kostet uns Geld' : db === 0 ? ', aber an den Verträgen verdienen wir nichts' : loss ? ', aber ein Zusatzauftrag kostet uns Geld' : ''}.`, result);
}

/** What the customer misses at offer `i`: the criterion with the largest loss against the really best offer. */
function complaint(state, i) {
  const t = trueUtility(state);
  const best = t.winners[0];
  if (best === undefined || best === i) return 'Das kann ich nicht nachvollziehen. Rechne bitte noch einmal nach.';
  const w = state.crit.map((c) => clamp(c.w, c.want));
  const loss = state.crit.map((_, k) => w[k] * (t.points[k][best] - t.points[k][i]));
  const k = loss.indexOf(Math.max(...loss));
  // Points the wrong way round: naming that criterion would give the mistake away.
  if (state.crit[k].less !== state.crit[k].truth) return `Mit ${state.offers[i].name} sind wir unzufrieden. Ein anderes Angebot passt besser zu dem, was wir besprochen haben.`;
  return `Mit ${state.offers[i].name} sind wir unzufrieden. ${state.crit[k].name}: ${rawText(state.crit[k], state.offers[i].raw[k])}. Da gab es Besseres!`;
}

export const rawText = (c, x) => (c.money ? eur(x) : `${de(x)}\u00a0${c.unit}`);

/** Money in the account after the hand-in. */
export const account = (state) => state.konto + outcome(state).money;

// ---------------------------------------------------------------- status

const entry = (id, kind, text, why) => ({ id, kind, text, why });

function kalkStatus(state, repair, build) {
  const r = calculate(state);
  const real = kalkReality(state);
  const [, budget] = state.facts.vk;
  const floor = lowestList(state);
  const out = [];
  const supplier = state.suppliers?.[state.supplier];
  if (supplier && supplier.tage > state.tage) out.push(entry('frist', 'bad', `${supplier.name} liefert erst in ${days(supplier.tage, 'Tagen')}. ${state.kunde} braucht es in höchstens ${days(state.tage, 'Tagen')}.`, 'Der Liefertermin ist ein Muss. Wer ihn nicht schafft, scheidet aus, auch mit dem niedrigsten Bezugspreis.'));
  if (impossible(r)) {
    return [...out, state.dir === 'rueck'
      ? entry('negativ', 'bad', 'Bei diesem Preis dürfte die Ware nichts mehr kosten.', 'Deine Kosten, dein Gewinn und die Nachlässe sind zusammen höher als der Verkaufspreis.')
      : entry('negativ', 'bad', 'Auf dem Blatt steht ein Preis unter 0\u00a0€.', 'An einer Stelle wird mehr abgezogen, als überhaupt da ist.')];
  }
  // The reason has to fit the direction: what is calculated follows from the rest, what is typed in does not.
  const nobody = floor !== null && r.list < floor;
  if (nobody) {
    out.push(entry('limit', 'bad', `Der Einkauf findet niemanden: Für ${eur(r.list)} liefert kein Distributor.`, `Unter ${eur(state.facts.list[0])} Listenpreis verkauft keiner. ${state.dir === 'rueck' ? 'Je mehr du für Kosten, Gewinn und Nachlässe einplanst, desto weniger bleibt für den Einkauf.' : 'Den Listeneinkaufspreis trägst du hier selbst ein.'}`));
  }
  if (budget !== null && r.lvp > budget) out.push(entry('teuer', 'bad', `${state.kunde}: „Das ist ${eur(r.lvp - budget)} teurer, als ich zahlen will.“`, `Die Grenze liegt bei ${eur(budget)}. ${state.dir === 'vor' ? 'Jeder Zuschlag im Schema landet am Ende im Preis.' : 'Den Listenverkaufspreis trägst du hier selbst ein, die Zuschläge ändern ihn nicht.'}`));
  const after = real.income === r.lvp ? 'Am Ende' : 'Nach Rabatt und Skonto';
  // "Gewinn" and "Selbstkosten" are the amounts of the sheet. If it is wrong, the real ones get other words.
  const { exact } = real;
  const open = kalkDeviations(state).some((d) => d.id !== 'wert-gewinn');
  const why = exact ? `Der Kunde zahlt am Ende ${eur(real.income)}. Deine Selbstkosten sind ${eur(real.cost)}. Die Differenz ist dein Gewinn.`
    : `Abgerechnet wird, was vereinbart ist, nicht was im Blatt steht: Der Kunde zahlt am Ende ${eur(real.income)}, und der Auftrag kostet dich ${eur(real.cost)}.`;
  if (build && nobody) return out; // no purchase, no profit
  if (build && !exact) {
    // The real amounts are what the learner is about to find out, so only the direction is told.
    const [kind, text] = real.profit < 0 ? ['bad', 'zahlst du bei diesem Auftrag drauf'] : real.ok ? open ? ['warn', 'bleibt genug Gewinn übrig. Es stimmen aber noch nicht alle deine Angaben'] : ['ok', 'bleibt genug Gewinn übrig'] : ['warn', `bleibt zu wenig übrig. Deine Chefin will mindestens ${leastProfit(state)}`];
    return [...out, entry('gewinn', kind, `Mit dem, was wirklich vereinbart ist, ${text}.`, open ? 'Abgerechnet wird, was vereinbart ist, nicht was im Blatt steht. Gezählt wird das Ergebnis, sobald alle Angaben stimmen.'
      : 'Der Einkauf bekommt die Ware unter deinem Limit. Deshalb bleibt mehr übrig, als auf dem Blatt geplant ist.')];
  }
  const left = `${eur(real.profit)} ${exact ? 'Gewinn' : 'übrig'}`;
  const really = exact ? '' : 'wirklich ';
  if (real.profit < 0) out.push(entry('gewinn', 'bad', `${after} fehlen ${really}${eur(-real.profit)}. Du zahlst bei diesem Auftrag drauf.`, why));
  else if (!real.ok) out.push(entry('gewinn', repair ? 'bad' : 'warn', `${after} bleiben ${really}nur ${left}. Deine Chefin will mindestens ${leastProfit(state)}.`, why));
  else if (!repair || !out.length) out.push(entry('gewinn', 'ok', `${after} bleiben ${really}${left}${exact && real.pct !== null ? ` (${pct(real.pct)} der Selbstkosten)` : ''}.`, why));
  return out;
}

function nutzStatus(state, repair) {
  const u = utility(state);
  const names = u.winners.map((i) => state.offers[i].name);
  const out = [];
  if (!names.length) out.push(entry('leer', 'bad', 'Kein Angebot ist mehr im Rennen.', 'Alle Angebote sind ausgeschieden. Nimm mindestens eines wieder auf.'));
  else if (names.length > 1) out.push(entry('gleich', 'warn', `Gleichstand: ${listed(names)} haben denselben Nutzwert.`, repair ? 'Bei Gleichstand gibt es keinen klaren Sieger.' : 'Bei Gleichstand entscheiden weitere Kriterien, oder du prüfst die Gewichte noch einmal.'));
  else out.push(entry('vorn', 'ok', `${names[0]} liegt mit ${points(u.totals[u.winners[0]])} Punkten vorn.`, null));
  if (repair) {
    const right = trueUtility(state).winners;
    if (u.winners.some((i) => !right.includes(i))) {
      const i = u.winners.find((x) => !right.includes(x));
      const text = state.offers[i].muss ? complaint(state, i) : `${state.stop} Die Bestellung bei ${state.offers[i].name} ist gestoppt.`;
      out.push(entry('beschwerde', 'bad', `${state.kunde}: „${text}“`, 'Der höchste Nutzwert steht beim falschen Angebot. Die Auswertung passt nicht zu dem, was im Gespräch vereinbart war.'));
    }
  }
  return out;
}

function beStatus(state, repair) {
  const plan = breakEven(state);
  const real = realPlan(state);
  const out = [];
  // Results always come from the agreed costs. If the sheet shows other figures, the message says so.
  const source = ['variable', 'fix', 'menge', 'result'].every((x) => plan[x] === real[x]) ? ''
    : state.docs.length ? 'Mit den Werten aus den Unterlagen: '
      : `In Wirklichkeit (${state.items.filter((x) => x.kind !== x.truth).map((x) => `${x.name}: ${x.truth === 'fix' ? 'fix' : 'variabel'}`).join(', ')}): `; // free scenes have no papers
  const cap = state.facts.price?.[1] ?? null;
  if (cap !== null && state.price > cap && state.facts.price[0] === null) out.push(entry('teuer', 'bad', `Für ${eur(state.price)} kauft das niemand.`, `Bei der Konkurrenz kostet das Gleiche ${eur(cap)}.`));
  if (real.db === 0) out.push(entry('db', 'bad', `${source}Von jedem Vertrag bleibt nichts für die Fixkosten übrig.`, 'Der Preis deckt genau die variablen Kosten, der Deckungsbeitrag ist 0\u00a0€. Das ist die kurzfristige Preisuntergrenze. Mehr Absatz hilft hier nicht.'));
  if (real.db < 0) out.push(entry('db', 'bad', `${source}Jeder verkaufte Vertrag kostet dich ${eur(-real.db)} extra.`, 'Der Preis deckt nicht einmal die variablen Kosten. Der Deckungsbeitrag ist nicht positiv, also hilft auch mehr Absatz nicht.'));
  if (repair && plan.be !== real.be) {
    // The trial month is over: its number of contracts and its result never change, only what the plan says.
    const left = state.probe * real.db - real.fix;
    const covered = plan.be !== null && state.probe >= plan.be;
    const claim = plan.be === null ? 'Laut Plan lohnt sich das Paket nie.' : `Laut Plan sind ab ${contracts(plan.be, 'Verträgen')} alle Kosten gedeckt.`;
    const still = covered === left >= 0 ? '' : 'trotzdem ';
    out.push(entry('plan', 'bad', `${claim} Im Probemonat gab es ${contracts(state.probe)}, und ${left < 0 ? `es fehlten ${still}${eur(-left)}` : `das Geld hat ${still}gereicht`}.`, `Wirklich gedeckt sind die Kosten ab ${contracts(real.be, 'Verträgen')}.`));
  }
  if (repair && plan.be === real.be && !beDeviations(state).length) {
    out.push(entry('probe', 'ok', `Der Plan passt jetzt zum Probemonat.${state.sent ? '' : ' Leg ihn der Chefin vor.'}`, `Gedeckt sind die Kosten ab ${contracts(real.be, 'Verträgen')}.`));
  }
  if (state.capacity && usedCapacity(state) > state.capacity) out.push(entry('kapazitaet', 'bad', `Das Team schafft ${contracts(state.capacity)}, geplant sind ${de(usedCapacity(state))}.`, 'Mit mehr Leuten würden auch die Fixkosten steigen. Freie Kapazität ist die Voraussetzung für Zusatzaufträge unter den Selbstkosten.'));
  for (const [i, x] of (state.extras ?? []).entries()) {
    if (x.on && x.price < real.variable) out.push(entry(`verlust-${i}`, 'warn', `${source}${x.name} kostet dich ${eur(x.n * (real.variable - x.price))} im Monat.`, `Der Preis von ${eur(x.price)} liegt unter den variablen Kosten von ${eur(real.variable)}. Das ist die kurzfristige Preisuntergrenze.`));
  }
  if (!repair) {
    const n = contracts(real.menge + usedCapacity(state) - demandAt(state), 'Verträgen');
    const why = `Erlöse ${eur(real.revenue + (state.extras ?? []).reduce((s, x) => s + (x.on ? x.n * x.price : 0), 0))}, davon gehen variable und fixe Kosten ab.`;
    const short = real.result < state.target ? ` Deine Chefin will mindestens ${eur(state.target)}.` : '';
    if (real.result < 0) out.push(entry('ergebnis', 'bad', `${source}Bei ${n} machst du im Monat ${eur(-real.result)} Verlust.`, why));
    else if (real.result === 0) out.push(entry('ergebnis', short ? 'warn' : 'ok', `${source}Bei ${n} machst du im Monat weder Gewinn noch Verlust.${real.be === real.menge && !state.extras?.some((x) => x.on) ? ' Das ist genau die Gewinnschwelle.' : ''}${short}`, why));
    else out.push(entry('ergebnis', short ? 'warn' : 'ok', `${source}Bei ${n} machst du im Monat ${eur(real.result)} Gewinn.${short}`, why));
  }
  return out;
}

const OPEN = {
  kalk: 'Die Kalkulation passt noch nicht zu den Unterlagen.', nutz: 'Die Auswertung passt noch nicht zum Gesprächsprotokoll.', be: 'Der Plan passt noch nicht zu den Unterlagen.',
};

export function status(state, task) {
  const repair = task.mode === 'reparieren';
  let extra = deviations(state);
  if (repair) extra = extra.filter((d) => !state.given.includes(d.id)); // the searched fault stays silent
  else if (state.scene === 'kalk') {
    // While filling in: one collected note instead of one per empty field.
    const open = extra.filter((d) => d.id.startsWith('wert-'));
    if (open.length > 1) {
      extra = [{ id: 'unterlagen', text: `Passt noch nicht zu den Unterlagen: ${open.map((d) => d.name).join(', ')}.`, why: 'Abgerechnet wird, was vereinbart ist, nicht was in deiner Kalkulation steht.' }, ...extra.filter((d) => !open.includes(d))];
    }
  }
  const list = { kalk: kalkStatus, nutz: nutzStatus, be: beStatus }[state.scene](state, repair, task.mode === 'bauen');
  const said = outcome(state);
  const sent = said.kind === 'offen' ? [] : [entry('antwort', said.kind === 'gut' ? 'ok' : 'bad', `${said.wer}: „${said.text}“${said.money ? ` Kontostand: ${eur(account(state))}.` : ''}`, said.kind === 'gut' ? null : 'Ändere etwas und versuche es gleich noch einmal. Das kostet dich hier nichts.')];
  const all = [...sent, ...list, ...extra.map((d) => entry(d.id, 'warn', d.text, d.why))];
  // Only green although the searched fault is still there: say so, but not where.
  const open = repair && all.every((x) => x.kind === 'ok') && !(state.scene === 'kalk' ? kalkIsRight(state) : deviations(state).length === 0);
  return open ? [entry('offen', 'warn', OPEN[state.scene], null), ...all] : all;
}

// ---------------------------------------------------------------- goals

const goal = (id, text, ok) => ({ id, text, ok });

/** The sheet is right if every price is right to the cent (whatever way led there) and the values are as agreed. */
function kalkIsRight(state) {
  const v = { ...state.v };
  for (const f of VALUES) if (state.facts[f] && state.facts[f][0] === state.facts[f][1]) v[f] = state.facts[f][0];
  const want = calculate(sheet(state.dir, v));
  const now = calculate(state);
  return wrongValues(state).length === 0 && PRICES.every((p) => want[p] === now[p]);
}

export function goals(state, task) {
  if (task.mode === 'frei') return [];
  const said = outcome(state);
  if (state.scene === 'kalk') {
    const sent = goal('auftrag', `Angebot abgegeben, ${state.kunde} nimmt es an`, said.kind === 'gut');
    if (task.mode === 'reparieren') return [goal('stimmt', 'Die Kalkulation stimmt von oben bis unten und passt zu den Unterlagen', kalkIsRight(state)), sent];
    const out = [];
    if (state.suppliers) {
      const punctual = state.suppliers[state.supplier].tage <= state.tage;
      out.push(goal('frist', `Lieferung in höchstens ${days(state.tage, 'Tagen')}`, punctual));
      out.push(goal('bezug', 'Kein anderer pünktlicher Lieferant hat einen niedrigeren Bezugspreis', punctual && cheapest(state)));
    }
    if (!state.short) out.push(goal('unterlagen', 'Alle Angaben und Rechenwege passen zu den Unterlagen', kalkDeviations(state).length === 0));
    out.push(goal('gewinn', `Am Ende bleiben mindestens ${pct(state.facts.gewinn[0])} Gewinn`, kalkReality(state).ok && wrongValues(state).every((f) => f === 'gewinn')));
    return [...out, sent];
  }
  if (state.scene === 'nutz') {
    const u = utility(state);
    if (state.flip) {
      const { nr, max, start } = state.flip;
      return [
        goal('sieger', `${state.offers[nr].name} hat allein den höchsten Nutzwert`, u.winners.length === 1 && u.winners[0] === nr),
        goal('summe', 'Die Gewichte ergeben zusammen 100\u00a0%', u.sum === 100),
        goal('nah', `Kein Gewicht ist mehr als ${max} Prozentpunkte vom Protokoll entfernt`, state.crit.every((c, k) => Math.abs(c.w - start[k]) <= max)),
        goal('richtig', 'Jeder beste Wert bekommt die meisten Punkte', state.crit.every((c) => c.less === c.truth)),
      ];
    }
    const right = nutzDeviations(state).length === 0;
    const sent = goal('auftrag', 'Der Zuschlag geht an das Angebot, das wirklich am besten passt', said.kind === 'gut');
    if (task.mode === 'reparieren') return [goal('stimmt', 'Die Auswertung passt zum Gesprächsprotokoll und lässt sich nachrechnen', right), sent];
    return [goal('wunsch', 'Die Gewichte passen zum Gesprächsprotokoll', !state.crit.some((c) => c.want && !inRange(c.w, c.want))), goal('summe', 'Die Gewichte ergeben zusammen 100\u00a0%', u.sum === 100), sent];
  }
  const right = beDeviations(state).length === 0;
  const sent = goal('auftrag', 'Plan vorgelegt, die Chefin ist einverstanden', said.kind === 'gut');
  if (task.mode === 'reparieren') return [goal('stimmt', 'Der Plan stimmt und passt zu den Unterlagen', right), sent];
  const cap = state.facts.price?.[1] ?? null;
  const out = [goal('gewinn', `Mindestens ${eur(state.target)} Gewinn im Monat`, realPlan(state).result >= state.target)];
  if (state.capacity) out.push(goal('kapazitaet', `Höchstens ${contracts(state.capacity)} insgesamt`, usedCapacity(state) <= state.capacity));
  if (cap !== null && state.facts.price[0] === null) out.push(goal('preis', `Der Preis liegt bei höchstens ${eur(cap)}`, state.price <= cap));
  out.push(goal('unterlagen', 'Kosten und Rechenweg passen zu den Unterlagen', right));
  return [...out, sent];
}

// ---------------------------------------------------------------- variants

const CUSTOMERS = [
  ['Zahnarztpraxis Seidel', 'Frau Seidel'], ['Tischlerei Brandt', 'Herr Brandt'], ['Fahrschule Kurvenreich', 'Frau Aydin'], ['Steuerbüro Lindner', 'Herr Lindner'],
  ['Musikschule Allegro', 'Frau Petrova'], ['Hofladen Wiesental', 'Herr Okafor'], ['Physiotherapie Balance', 'Frau Nguyen'], ['Autohaus Kessler', 'Herr Kessler'],
  ['Kita Sonnenhügel', 'Frau Wagner'], ['Buchhandlung Seitenweise', 'Herr Marin'],
];
const DEALERS = ['Distributor Elbtech', 'Großhandel Novasys', 'Distributor Kabelkontor', 'Großhandel Bitfracht', 'Distributor Harzdata'];
// Goods with a price range in full 10 €.
const SMALL = [['Notebook', 70, 140], ['Arbeitsplatz-PC', 60, 130], ['Tablet-Kasse', 50, 90], ['Netzwerkdrucker', 45, 110], ['Beamer', 60, 150]];
const MIDDLE = [['NAS-System', 120, 280], ['Firewall', 110, 260], ['Workstation', 190, 380], ['Multifunktionsgerät', 160, 390], ['WLAN-Paket', 130, 300]];
const LARGE = [['Server mit Einrichtung', 900, 1900], ['Telefonanlage', 800, 1800], ['Storage-System', 1200, 2600], ['Kassensystem für alle Filialen', 900, 2200]];

const upTo = (cents, step) => Math.ceil(cents / step) * step;
const downTo = (cents, step) => Math.floor(cents / step) * step;
const eq = (x) => [x, x];
const doc = (icon, title, ...lines) => ({ icon, title, lines });
const forward = (v) => calculate(sheet('vor', { ...v }));

function person(rnd) {
  const [kunde, wer] = pick(rnd, CUSTOMERS);
  return { kunde, wer, face: int(rnd, 0, 3), konto: int(rnd, 20, 90) * 10000 };
}

/** Common conditions; every value in hundredths. */
function conditions(rnd, goods) {
  const [ware, lo, hi] = pick(rnd, goods);
  return {
    ware,
    v: {
      list: int(rnd, lo, hi) * 1000, rabatt: pick(rnd, [5, 8, 10, 12, 15, 20]) * 100, skonto: pick(rnd, [200, 250, 300]), bezug: int(rnd, 3, 16) * 500,
      hk: pick(rnd, [15, 18, 20, 25, 30]) * 100, gewinn: pick(rnd, [8, 10, 12, 15]) * 100, kskonto: pick(rnd, [200, 300]), krabatt: pick(rnd, [5, 8, 10]) * 100, vk: 0,
    },
  };
}

const kalkVars = (v, p, ware) => {
  const r = forward(v);
  return {
    kunde: p.kunde, wer: p.wer, ware,
    ...Object.fromEntries(Object.keys(PERCENT_LIMITS).map((f) => [f, pct(v[f])])),
    ...Object.fromEntries([...PRICES, 'bezug'].map((f) => [f === 'bezug' ? 'bezug' : f, eur(r[f])])),
    betragRabatt: eur(r.rabatt), betragSkonto: eur(r.skonto), betragHk: eur(r.hk), betragGewinn: eur(r.gewinn), betragKskonto: eur(r.kskonto), betragKrabatt: eur(r.krabatt),
    restKskonto: pct(10000 - v.kskonto), restKrabatt: pct(10000 - v.krabatt), mehrGewinn: pct(10000 + v.gewinn), mehrHk: pct(10000 + v.hk),
  };
};

const dealerDoc = (name, v) => doc('📦', `Angebot: ${name}`, ['Listeneinkaufspreis (netto)', eur(v.list)], ['Rabatt', pct(v.rabatt)], ['Skonto bei Zahlung in 10 Tagen', pct(v.skonto)], ['Fracht und Verpackung', eur(v.bezug)]);
const bossDoc = (v, exact) => doc('📌', 'Notiz der Chefin', ['Handlungskosten', pct(v.hk)], [exact ? 'Gewinn' : 'Gewinn mindestens', pct(v.gewinn)]);
const customerDoc = (p, v, budget, exact) => doc('✉️', `Nachricht: ${p.wer}`, [exact ? 'Rabatt' : 'Rabatt mindestens', pct(v.krabatt)], [exact ? 'Skonto' : 'Skonto mindestens', pct(v.kskonto)], ['Listenpreis netto höchstens', eur(budget)]);

const euroLimits = (list, vk) => ({ list: [0, upTo(list * 2, 100000), 1000], bezug: [0, upTo(Math.max(list / 5, 10000), 10000), 500], vk: [0, upTo(vk * 2, 100000), 1000] });
const set = (field, x) => ({ type: 'set', field, value: x / 100, merge: field });
const SEND = { type: 'abgeben' };

function kalkState(p, dir, v, facts, more = {}) {
  const top = forward({ ...v, list: facts.list?.[0] || v.list, gewinn: facts.gewinn?.[0] ?? v.gewinn });
  return {
    scene: 'kalk', ...p, wish: 'Was kostet mich das?', ...sheet(dir, v), facts, lim: euroLimits(facts.list?.[0] || v.list, Math.max(top.lvp, facts.vk[1] ?? 0)),
    docs: [], given: [], fixed: false, short: false, sent: false, own: { list: dir !== 'rueck', vk: dir !== 'vor', gewinn: v.gewinn > 0 }, ways: {}, seen: {}, ...more,
  };
}

const supplierPrice = (s) => calculate(sheet('vor', { ...s, hk: 0, gewinn: 0, kskonto: 0, krabatt: 0 })).ep;
function withSupplier(state, nr) {
  const { list, rabatt, skonto, bezug } = state.suppliers[nr];
  return { supplier: nr, v: { ...state.v, list, rabatt, skonto, bezug }, facts: { ...state.facts, list: eq(list), rabatt: eq(rabatt), skonto: eq(skonto), bezug: eq(bezug) } };
}

const KALK_VARIANTS = {
  /** First steps: only the profit is missing. */
  start(rnd) {
    const p = person(rnd);
    const { ware, v } = conditions(rnd, SMALL);
    const all = { ...v, rabatt: 0, skonto: 0, bezug: 0, kskonto: 0, krabatt: 0 };
    const budget = upTo(forward({ ...all, gewinn: all.gewinn + 500 }).lvp, 1000);
    const facts = { ...Object.fromEntries(['list', 'rabatt', 'skonto', 'bezug', 'hk', 'kskonto', 'krabatt'].map((f) => [f, eq(all[f])])), gewinn: [all.gewinn, null], vk: [null, budget] };
    const state = kalkState(p, 'vor', { ...all, gewinn: 0 }, facts, { short: true, wish: `Mehr als ${eur(budget)} zahle ich nicht.` });
    return { state, vars: { ...kalkVars(all, p, ware), budget: eur(budget) }, solution: [set('gewinn', all.gewinn), SEND] };
  },

  /** Whole schema from the papers. */
  vor(rnd) {
    const p = person(rnd);
    const { ware, v } = conditions(rnd, MIDDLE);
    const budget = upTo(forward({ ...v, gewinn: v.gewinn + 400 }).lvp, 1000);
    const facts = { list: eq(v.list), rabatt: eq(v.rabatt), skonto: eq(v.skonto), bezug: eq(v.bezug), hk: eq(v.hk), gewinn: [v.gewinn, null], kskonto: [v.kskonto, null], krabatt: [v.krabatt, null], vk: [null, budget] };
    const empty = { ...v, rabatt: 0, skonto: 0, bezug: 0, hk: 0, gewinn: 0, kskonto: 0, krabatt: 0 };
    const state = kalkState(p, 'vor', empty, facts, { docs: [dealerDoc(pick(rnd, DEALERS), v), bossDoc(v), customerDoc(p, v, budget)], wish: 'Ich will Rabatt und Skonto!' });
    return { state, vars: { ...kalkVars(v, p, ware), budget: eur(budget) }, solution: [...['rabatt', 'skonto', 'bezug', 'hk', 'gewinn', 'kskonto', 'krabatt'].map((f) => set(f, v[f])), SEND] };
  },

  /** Market price given, highest purchase price wanted. */
  rueck(rnd) {
    const p = person(rnd);
    const { ware, v } = conditions(rnd, MIDDLE);
    const market = upTo(forward(v).lvp, 1000);
    const at = (gewinn) => calculate(sheet('rueck', { ...v, vk: market, gewinn })).list;
    const floor = downTo(at(v.gewinn + 200), 100);
    const facts = { rabatt: eq(v.rabatt), skonto: eq(v.skonto), bezug: eq(v.bezug), hk: eq(v.hk), list: [floor, null], gewinn: [v.gewinn, null], kskonto: [v.kskonto, null], krabatt: [v.krabatt, null], vk: [null, market] };
    const wish = upTo(market * 1.15, 1000);
    const docs = [
      doc('📦', `Rahmenvertrag: ${pick(rnd, DEALERS)}`, ['Rabatt', pct(v.rabatt)], ['Skonto', pct(v.skonto)], ['Fracht und Verpackung', eur(v.bezug)], ['Unter diesem Listenpreis verkauft niemand', eur(floor)]),
      bossDoc(v), customerDoc(p, v, market),
    ];
    const state = kalkState(p, 'rueck', { ...v, vk: wish, gewinn: 0, kskonto: 0, krabatt: 0 }, facts, { docs, wish: `Im Netz kostet es ${eur(market)}. Mehr zahle ich nicht.` });
    return { state, vars: { ...kalkVars(v, p, ware), markt: eur(market), grenze: eur(at(v.gewinn)), boden: eur(floor) }, solution: [set('vk', market), set('krabatt', v.krabatt), set('kskonto', v.kskonto), set('gewinn', v.gewinn), SEND] };
  },

  /** Purchase and sales price given: how much profit is left, and how to rescue it. */
  diff(rnd) {
    const p = person(rnd);
    const { x, ware, market } = until(() => {
      const c = conditions(rnd, MIDDLE);
      const v = { ...c.v, gewinn: pick(rnd, [5, 6, 8]) * 100 };
      return { x: v, ware: c.ware, market: downTo(forward({ ...v, rabatt: v.rabatt + 500, gewinn: v.gewinn + 150 }).lvp, 100) };
    }, (c) => calculate(sheet('diff', { ...c.x, vk: c.market })).gewinnPct < c.x.gewinn - 100);
    const most = x.rabatt + 500;
    const facts = { list: eq(x.list), rabatt: [x.rabatt, most], skonto: eq(x.skonto), bezug: eq(x.bezug), hk: eq(x.hk), gewinn: [x.gewinn, null], kskonto: [x.kskonto, null], krabatt: [x.krabatt, null], vk: [null, market] };
    const docs = [
      doc('📦', `Angebot: ${pick(rnd, DEALERS)}`, ['Listeneinkaufspreis (netto)', eur(x.list)], ['Rabatt', `${pct(x.rabatt)}, nach Verhandlung bis ${pct(most)}`], ['Skonto', pct(x.skonto)], ['Fracht und Verpackung', eur(x.bezug)]),
      bossDoc(x), customerDoc(p, x, market),
    ];
    const state = kalkState(p, 'diff', { ...x, vk: market, kskonto: 0, krabatt: 0 }, facts, { docs, wish: `${eur(market)} und keinen Cent mehr. Rabatt will ich auch.` });
    const before = calculate(sheet('diff', { ...x, vk: market }));
    const after = calculate(sheet('diff', { ...x, vk: market, rabatt: most }));
    return {
      state,
      vars: { ...kalkVars(x, p, ware), markt: eur(market), rabattMax: pct(most), sk: eur(after.sk), bvp: eur(after.bvp), rest: eur(after.gewinn), restProzent: pct(after.gewinnPct), vorher: before.gewinn < 0 ? `ein Verlust von ${eur(-before.gewinn)}` : `ein Gewinn von nur ${eur(before.gewinn)}` },
      solution: [set('krabatt', x.krabatt), set('kskonto', x.kskonto), set('rabatt', most), SEND],
    };
  },

  /** Three suppliers: the lowest list price is not the lowest Bezugspreis. */
  lieferant(rnd) {
    const p = person(rnd);
    const { ware, v } = conditions(rnd, MIDDLE);
    const names = shuffle(rnd, DEALERS).slice(0, 3);
    const tage = int(rnd, 5, 12);
    const { list: suppliers, best } = until(() => {
      const list = names.map((name) => ({
        name, list: v.list + int(rnd, -8, 12) * 1000, rabatt: pick(rnd, [0, 5, 8, 10, 12, 15, 20]) * 100, skonto: pick(rnd, [0, 200, 300]), bezug: int(rnd, 0, 18) * 500, tage: tage + int(rnd, -4, 6),
      }));
      const inTime = list.filter((s) => s.tage <= tage);
      return { list, best: inTime.sort((a, b) => supplierPrice(a) - supplierPrice(b))[0] };
    }, ({ list, best: b }) => {
      if (!b || list.filter((s) => s.tage <= tage).length !== 2) return false;
      const late = list.find((s) => s.tage > tage);
      const other = list.find((s) => s !== b && s !== late);
      return supplierPrice(late) < supplierPrice(b) - 500 && other.list < b.list && supplierPrice(other) > supplierPrice(b) + 1000;
    });
    const nr = suppliers.indexOf(best);
    const first = suppliers.findIndex((s, i) => i !== nr && s.tage <= tage);
    const x = { ...v, ...{ list: best.list, rabatt: best.rabatt, skonto: best.skonto, bezug: best.bezug } };
    const budget = upTo(forward({ ...x, gewinn: x.gewinn + 300 }).lvp, 1000);
    const docs = [bossDoc(v), doc('✉️', `Nachricht: ${p.wer}`, ['Lieferung in höchstens', `${tage} Tagen`], ['Rabatt', pct(v.krabatt)], ['Skonto', pct(v.kskonto)], ['Listenpreis netto höchstens', eur(budget)])];
    const facts = { hk: eq(v.hk), gewinn: [v.gewinn, null], kskonto: [v.kskonto, null], krabatt: [v.krabatt, null], vk: [null, budget] };
    const state0 = kalkState(p, 'vor', { ...v, gewinn: 0 }, { ...facts, list: eq(Math.max(...suppliers.map((s) => s.list))) }, { docs, tage, suppliers, wish: `Ich brauche es in ${tage} Tagen.` });
    const state = { ...state0, ...withSupplier(state0, first) };
    return { state, vars: { ...kalkVars(x, p, ware), budget: eur(budget), tage, lieferant: best.name, zuSpaet: suppliers.find((s) => s.tage > tage).name, billig: suppliers[first].name }, solution: [{ type: 'lieferant', nr }, set('gewinn', v.gewinn), SEND] };
  },

  frei(rnd) {
    const p = person(rnd);
    const { ware, v } = conditions(rnd, MIDDLE);
    const budget = upTo(forward({ ...v, gewinn: v.gewinn + 500 }).lvp, 1000);
    const state = kalkState(p, 'vor', v, { gewinn: [0, null], vk: [null, budget] }, { wish: `Mehr als ${eur(budget)} zahle ich nicht.` });
    state.lim = { list: [0, 2000000, 1000], bezug: [0, 100000, 500], vk: [0, 3000000, 1000] };
    return { state, vars: { ...kalkVars(v, p, ware), budget: eur(budget) }, solution: [] };
  },
};

/** Typical mistakes in the schema: what is wrong at the start and which step repairs it. */
const KALK_FAULTS = {
  kundenskonto: { goods: LARGE, wrong: (x) => ({ m: { ...x.m, kskonto: { base: 'bvp', how: 'vom' } } }), row: 'kskonto', name: 'Das Kundenskonto wurde vom Barverkaufspreis gerechnet statt im Hundert.' },
  kundenrabatt: { goods: MIDDLE, wrong: (x) => ({ m: { ...x.m, krabatt: { base: 'zvp', how: 'vom' } } }), row: 'krabatt', name: 'Der Kundenrabatt wurde vom Zielverkaufspreis gerechnet statt im Hundert.' },
  bezugskosten: { goods: MIDDLE, wrong: (x) => ({ v: { ...x.v, bezug: 0 } }), row: 'bezug', name: 'Die Bezugskosten fehlten.' },
  lieferskonto: { goods: LARGE, wrong: (x) => ({ m: { ...x.m, skonto: { base: 'list', how: 'vom' } } }), row: 'skonto', name: 'Das Lieferskonto wurde vom Listeneinkaufspreis gerechnet statt vom Zieleinkaufspreis.' },
  gewinnbasis: { goods: MIDDLE, wrong: (x) => ({ m: { ...x.m, gewinn: { base: 'ep', how: 'vom' } } }), row: 'gewinn', name: 'Der Gewinn wurde auf den Bezugspreis gerechnet statt auf die Selbstkosten.' },
  brutto: { goods: MIDDLE, high: true, wrong: (x) => ({ v: { ...x.v, list: divRound(x.v.list * 119, 100) } }), row: 'list', name: 'Als Listeneinkaufspreis stand der Bruttopreis da.' },
};

function kalkFault(rnd, fault) {
  const p = person(rnd);
  const ids = fault === 'zwei' ? shuffle(rnd, ['kundenskonto', 'kundenrabatt', 'bezugskosten', 'lieferskonto', 'gewinnbasis']).slice(0, 2) : [fault];
  const faults = ids.map((id) => KALK_FAULTS[id]);
  const { ware, v } = conditions(rnd, faults[0].goods);
  const right = sheet('vor', v);
  const good = calculate(right);
  const wrong = faults.reduce((x, f) => ({ ...x, ...f.wrong(x) }), right);
  const bad = calculate(wrong);
  // Too expensive: the limit lies between both prices. Too cheap: the right price still fits.
  const budget = faults[0].high ? upTo(good.lvp + divRound((bad.lvp - good.lvp) * 3, 10), 1000) : upTo(good.lvp + good.lvp / 40, 1000);
  const facts = { ...Object.fromEntries(['list', 'rabatt', 'skonto', 'bezug', 'hk', 'gewinn', 'kskonto', 'krabatt'].map((f) => [f, eq(v[f])])), vk: [null, budget] };
  const offer = dealerDoc(pick(rnd, DEALERS), v);
  offer.lines.splice(1, 0, ['Mit 19\u00a0% Umsatzsteuer (brutto)', eur(divRound(v.list * 119, 100))]);
  const state = kalkState(p, 'vor', wrong.v, facts, { m: wrong.m, fixed: true, docs: [offer, bossDoc(v, true), customerDoc(p, v, budget, true)], wish: faults[0].high ? 'So teuer? Bitte neu rechnen.' : 'Schickst du mir das neue Angebot?' });
  state.given = deviations(state).map((d) => d.id);
  const solution = faults.map((f) => (f.row === 'bezug' || f.row === 'list' ? set(f.row, v[f.row]) : { type: 'weg', row: f.row, ...right.m[f.row] }));
  const names = STEPS.filter((s) => faults.some((f) => f.row === s.id)).map((s) => NAMES[s.id]);
  return {
    state,
    vars: {
      ...kalkVars(v, p, ware), budget: eur(budget), falsch: eur(bad.lvp), unterschied: eur(Math.abs(bad.lvp - good.lvp)), brutto: eur(divRound(v.list * 119, 100)),
      falschKskonto: eur(percentAmount(good.bvp, v.kskonto, 'vom')), falschKrabatt: eur(percentAmount(good.zvp, v.krabatt, 'vom')), falschSkonto: eur(percentAmount(good.list, v.skonto, 'vom')), falschGewinn: eur(percentAmount(good.ep, v.gewinn, 'vom')),
      zeilen: listed(names), fehler: faults.map((f) => f.name).join(' '),
    },
    solution: [...solution, SEND],
  };
}

/** Backwards: profit taken from the wrong base. */
function rueckFault(rnd) {
  const p = person(rnd);
  const { ware, v } = conditions(rnd, MIDDLE);
  const market = upTo(forward(v).lvp, 1000);
  const x = { ...v, vk: market };
  const right = sheet('rueck', x);
  const good = calculate(right);
  const wrong = { ...right, m: { ...right.m, gewinn: { base: 'bvp', how: 'vom' } } };
  const bad = calculate(wrong);
  const floor = divRound(good.list + bad.list, 2);
  const facts = { ...Object.fromEntries(['rabatt', 'skonto', 'bezug', 'hk', 'gewinn', 'kskonto', 'krabatt'].map((f) => [f, eq(x[f])])), list: [floor, null], vk: eq(market) };
  const docs = [
    doc('📦', `Rahmenvertrag: ${pick(rnd, DEALERS)}`, ['Rabatt', pct(v.rabatt)], ['Skonto', pct(v.skonto)], ['Fracht und Verpackung', eur(v.bezug)]),
    bossDoc(v, true), doc('✉️', `Nachricht: ${p.wer}`, ['Rabatt', pct(v.krabatt)], ['Skonto', pct(v.kskonto)], ['Listenpreis netto', eur(market)]),
  ];
  const state = kalkState(p, 'rueck', x, facts, { m: wrong.m, fixed: true, docs, wish: `${eur(market)}, wie besprochen. Klappt das?` });
  state.given = deviations(state).map((d) => d.id);
  return {
    state,
    vars: { ...kalkVars(v, p, ware), markt: eur(market), limitFalsch: eur(bad.list), limit: eur(good.list), bvp: eur(good.bvp), sk: eur(good.sk), betragGewinn: eur(good.gewinn), falschGewinn: eur(bad.gewinn) },
    solution: [{ type: 'weg', row: 'gewinn', ...right.m.gewinn }, SEND],
  };
}

// ---- utility analysis ----

const SERVICES = ['Cloud-Backup', 'Telefonie aus der Cloud', 'Ticketsystem', 'Dokumentenverwaltung', 'Fernwartung'];
const VENDORS = ['Nordlicht IT', 'Datenhof', 'Kubus Systeme', 'Wolkenkontor', 'Bytewerk', 'Helio Services'];
const CRITERIA = {
  preis: { name: 'Preis', unit: '€', money: true, truth: true, raw: (rnd) => int(rnd, 60, 240) * 100, wish: 'Es darf nicht zu viel kosten' },
  reaktion: { name: 'Reaktionszeit', unit: 'h', truth: true, raw: (rnd) => pick(rnd, [1, 2, 4, 6, 8, 12, 24]), wish: 'Bei einer Störung muss schnell jemand helfen' },
  bewertung: { name: 'Zufriedenheit', unit: 'von 100', truth: false, raw: (rnd) => int(rnd, 55, 98), wish: 'Andere Kunden sollen zufrieden sein' },
  speicher: { name: 'Speicherplatz', unit: 'GB', truth: false, raw: (rnd) => pick(rnd, [100, 200, 250, 500, 750, 1000]), wish: 'Wir brauchen viel Platz' },
  start: { name: 'Zeit bis zum Start', unit: 'Tage', truth: true, raw: (rnd) => int(rnd, 3, 40), wish: 'Es soll bald losgehen' },
};
const MUST = [
  ['Die Daten bleiben in der EU', 'Unsere Datenschutzbeauftragte sagt Nein.'],
  ['Zertifikat nach ISO 27001', 'Unsere Revision sagt Nein.'],
  ['Kündbar zum Monatsende', 'Unsere Geschäftsführung unterschreibt das nicht.'],
];

function nutzBase(rnd, count = 4) {
  const keys = ['preis', ...shuffle(rnd, Object.keys(CRITERIA).slice(1)).slice(0, count - 1)];
  const names = shuffle(rnd, VENDORS).slice(0, 3);
  return {
    keys,
    crit: keys.map((k) => ({ name: CRITERIA[k].name, unit: CRITERIA[k].unit, money: CRITERIA[k].money === true, truth: CRITERIA[k].truth, less: CRITERIA[k].truth, w: 0, want: null })),
    offers: names.map((name) => ({ name, raw: keys.map((k) => CRITERIA[k].raw(rnd)), muss: true, out: false })),
  };
}
const withWeights = (crit, w) => crit.map((c, k) => ({ ...c, w: w[k] }));
/** Lead of the best offer over the next one in hundredths; 0 = tie. */
function lead({ totals, winners }, offers) {
  if (winners.length !== 1) return 0;
  return Math.min(...offers.map((o, i) => (o.out || i === winners[0] ? Infinity : totals[winners[0]] - totals[i])));
}
const allDifferent = (offers) => offers[0].raw.every((_, k) => new Set(offers.map((o) => o.raw[k])).size === 3);
const nutzState = (p, b, more) => ({ scene: 'nutz', ...p, wish: 'Welches Angebot sollen wir nehmen?', crit: b.crit, offers: b.offers, muss: null, stop: '', order: null, docs: [], given: [], sent: false, ...more });
const nutzVars = (p, ware, state, winner) => ({
  kunde: p.kunde, wer: p.wer, ware, sieger: state.offers[winner].name,
  gewichte: state.crit.map((c) => `${c.name} ${c.w}\u00a0%`).join(', '),
});
const WEIGHTS = [[40, 30, 20, 10], [35, 30, 20, 15], [30, 40, 20, 10], [25, 40, 20, 15], [20, 35, 30, 15], [45, 25, 20, 10]];
const weightTask = (nr, value) => ({ type: 'gewicht', nr, value, merge: `gewicht-${nr}` });

const NUTZ_VARIANTS = {
  wunsch(rnd) {
    const p = person(rnd);
    const ware = pick(rnd, SERVICES);
    const w = [25, 45, 20, 10];
    const min = [20, 40, 10, 10];
    // The winner with equal weights loses for every split that fits the talk (the four corners are enough,
    // totals are linear), so the learner always sees what the weights do.
    const b = until(() => nutzBase(rnd), (x) => {
      if (!allDifferent(x.offers)) return false;
      const table = pointsTable(x.crit, x.offers);
      const best = rank(withWeights(x.crit, w), x.offers, table);
      if (lead(best, x.offers) < 30) return false;
      const before = rank(withWeights(x.crit, [25, 25, 25, 25]), x.offers, table).winners;
      return before.length === 1 && min.every((_, up) => {
        const { totals } = rank(withWeights(x.crit, min.map((m, k) => m + (k === up ? 20 : 0))), x.offers, table);
        return before.every((i) => totals[i] < totals[best.winners[0]]);
      });
    });
    const crit = b.crit.map((c, k) => ({ ...c, w: 25, want: [min[k], null] }));
    const docs = [doc('📝', `Gespräch mit ${p.kunde}`, ...b.keys.map((key, k) => [`${CRITERIA[key].name} („${CRITERIA[key].wish}“)`, `mindestens ${min[k]} %`]))];
    const state = nutzState(p, { ...b, crit }, { docs });
    const winner = rank(withWeights(b.crit, w), b.offers).winners[0];
    return {
      state, vars: { ...nutzVars(p, ware, { ...state, crit: withWeights(b.crit, w) }, winner), wichtig: b.crit[1].name, vorher: b.offers[utility(state).winners[0]].name },
      solution: [weightTask(0, 25), weightTask(1, w[1]), weightTask(2, w[2]), weightTask(3, w[3]), { type: 'zuschlag', nr: winner }].filter((a) => a.type !== 'gewicht' || a.value !== 25),
    };
  },

  /** Sensitivity: how far must a weight move until another offer wins? */
  kippen(rnd) {
    const p = person(rnd);
    const ware = pick(rnd, SERVICES);
    const found = until(() => {
      const b = nutzBase(rnd);
      const w = pick(rnd, WEIGHTS);
      if (!allDifferent(b.offers)) return null;
      const table = pointsTable(b.crit, b.offers);
      const now = rank(withWeights(b.crit, w), b.offers, table);
      if (lead(now, b.offers) < 20) return null;
      // Smallest shift between two weights that makes a single other offer win.
      for (let d = 1; d <= 9; d += 1) {
        for (let up = 0; up < 4; up += 1) {
          for (let down = 0; down < 4; down += 1) {
            if (up === down || w[down] < d) continue;
            const next = w.map((x, k) => x + (k === up ? d : k === down ? -d : 0));
            const r = rank(withWeights(b.crit, next), b.offers, table);
            if (r.winners.length === 1 && r.winners[0] !== now.winners[0]) return { b, w, d, up, down, next, from: now.winners[0], to: r.winners[0] };
          }
        }
      }
      return null;
    }, (x) => x !== null && x.d >= 3);
    const { b, w, d, up, down, next, from, to } = found;
    const crit = withWeights(b.crit, w);
    const max = d + 1;
    const docs = [doc('📝', `Gespräch mit ${p.kunde}`, ...crit.map((c) => [c.name, `${c.w}\u00a0%`]))];
    const state = nutzState(p, { ...b, crit }, { docs, flip: { nr: to, max, start: w }, wish: `Ist der Vorsprung von ${b.offers[from].name} sicher?` });
    return {
      state,
      vars: { ...nutzVars(p, ware, state, from), anderer: b.offers[to].name, max, hoch: crit[up].name, runter: crit[down].name, hochNeu: next[up], runterNeu: next[down], schritt: d },
      solution: [weightTask(up, next[up]), weightTask(down, next[down])],
    };
  },

  frei(rnd) {
    const p = person(rnd);
    const b = until(() => nutzBase(rnd), (x) => allDifferent(x.offers));
    const [muss, stop] = pick(rnd, MUST);
    const bad = int(rnd, 0, 2);
    const offers = b.offers.map((o, i) => ({ ...o, muss: i !== bad }));
    const state = nutzState(p, { crit: withWeights(b.crit, pick(rnd, WEIGHTS)), offers }, { muss, stop });
    return { state, vars: { kunde: p.kunde, wer: p.wer, ware: pick(rnd, SERVICES), muss }, solution: [] };
  },
};

function nutzFault(rnd, fault) {
  const p = person(rnd);
  const ware = pick(rnd, SERVICES);
  const [muss, stop] = pick(rnd, MUST);
  const x = until(() => {
    const b = nutzBase(rnd);
    const w = pick(rnd, WEIGHTS);
    const crit = withWeights(b.crit, w).map((c) => ({ ...c, want: eq(c.w) }));
    let wrong = crit;
    let { offers } = b;
    let nr = 0;
    let fix;
    if (fault === 'summe') {
      nr = int(rnd, 0, 3);
      wrong = crit.map((c, k) => (k === nr ? { ...c, w: c.w + pick(rnd, [15, 20, 25]) } : c));
      fix = weightTask(nr, w[nr]);
    } else if (fault === 'richtung') {
      wrong = crit.map((c, k) => (k === 0 ? { ...c, less: false } : c));
      fix = { type: 'punkte', nr: 0, less: true };
    } else {
      nr = int(rnd, 0, 2);
      offers = offers.map((o, i) => ({ ...o, muss: i !== nr }));
      fix = { type: 'raus', nr, out: true };
    }
    const now = rank(wrong, offers);
    const good = rank(crit, offers.map((o) => ({ ...o, out: !o.muss })));
    return { b, crit, wrong, offers, nr, fix, now, good };
  }, (c) => allDifferent(c.offers) && lead(c.now, c.offers) >= 10 && c.good.winners.length === 1 && c.good.winners[0] !== c.now.winners[0]
    && lead(c.good, c.offers.map((o) => ({ ...o, out: !o.muss }))) >= 10 && (fault !== 'muss' || c.now.winners[0] === c.nr));
  const docs = [doc('📝', `Gespräch mit ${p.kunde}`, ...x.crit.map((c) => [c.name, `${c.w}\u00a0%`]), ...(fault === 'muss' ? [['Muss-Kriterium', muss]] : []))];
  const state = nutzState(p, { crit: x.wrong, offers: x.offers }, { docs, ...(fault === 'muss' ? { muss, stop } : {}), wish: 'Da hat etwas nicht gepasst. Schau bitte noch einmal drüber.' });
  state.given = deviations(state).map((d) => d.id);
  const best = x.good.winners[0];
  const prices = x.offers.map((o) => o.raw[0]);
  return {
    state,
    vars: {
      ...nutzVars(p, ware, { ...state, crit: x.crit }, best), falscher: x.offers[x.now.winners[0]].name, kriterium: x.crit[Math.min(x.nr, 3)].name, summe: x.now.sum, gewichtFalsch: x.wrong[Math.min(x.nr, 3)].w, gewicht: x.crit[Math.min(x.nr, 3)].w, muss,
      teuer: x.offers[prices.indexOf(Math.max(...prices))].name, guenstig: x.offers[prices.indexOf(Math.min(...prices))].name, nutzwert: points(x.good.totals[best]),
    },
    solution: [x.fix, { type: 'zuschlag', nr: best }],
  };
}

// ---- break-even ----

const PACKAGES = ['Managed Backup', 'Support-Paket', 'Firewall-Betreuung', 'Drucker-Service', 'Patch-Service'];
const cost = (name, v, truth, more = {}) => ({ name, v, kind: truth, truth, fact: eq(v), lim: [0, upTo(v * 2, truth === 'fix' ? 10000 : 1000), truth === 'fix' ? 1000 : 50], ...more });

function beState(rnd, price, items, menge, facts, more = {}) {
  return {
    scene: 'be', kunde: 'deine Chefin', wer: 'Chefin', face: 0, konto: int(rnd, 20, 90) * 10000, wish: 'Lohnt sich das Paket?',
    price, items, menge, demand: null, extras: null, capacity: null, target: 0, teiler: 'db', runden: 'auf', facts,
    lim: { price: [0, upTo(price * 2, 1000), 100], menge: [0, upTo(menge * 2, 50), 1] }, docs: [], given: [], sent: false, ...more,
  };
}
const beVars = (state, paket) => {
  const r = realPlan(state);
  return { paket, preis: eur(clamp(state.price, state.facts.price)), var: eur(r.variable), fix: eur(r.fix), db: eur(r.db), be: r.be === null ? 'nie' : de(r.be), menge: de(r.menge) };
};
const costDoc = (items) => doc('🧾', 'Kosten im Monat', ...items.map((i) => [i.name, `${eur(i.fact[0])}${i.truth === 'var' ? ' je Vertrag' : ' im Monat'}`]));

const BE_VARIANTS = {
  /** Loss at the start: the price must cover variable costs, fixed costs and a profit. */
  preis(rnd) {
    const paket = pick(rnd, PACKAGES);
    const menge = int(rnd, 6, 16) * 5;
    const variable = int(rnd, 8, 22) * 100;
    const items = [cost('Lizenz je Vertrag', variable, 'var'), cost('Technik und Personal', int(rnd, 9, 24) * 10000, 'fix')];
    const target = int(rnd, 2, 5) * 10000;
    const need = upTo(variable + (items[1].v + target) / menge, 100);
    const cap = need + int(rnd, 2, 5) * 100;
    const start = downTo(variable + (items[1].v / menge) * 0.7, 100);
    const facts = { price: [null, cap], menge: eq(menge) };
    const docs = [costDoc(items), doc('📈', 'Marktforschung', ['Erwartete Kunden', `${menge} Verträge`], ['Gleiches Paket bei der Konkurrenz', eur(cap)])];
    const state = beState(rnd, start, items, menge, facts, { target, docs, wish: `Ich will ${eur(target)} Gewinn im Monat.` });
    return { state, vars: { ...beVars({ ...state, price: need }, paket), start: eur(start), ziel: eur(target), grenze: eur(cap) }, solution: [set('preis', need), SEND] };
  },

  /** Rescue with three levers; a higher price costs customers. */
  retten(rnd) {
    const paket = pick(rnd, PACKAGES);
    const x = until(() => {
      const price = int(rnd, 28, 60) * 100;
      const variable = divRound(price * int(rnd, 50, 65), 10000) * 100;
      const fix = int(rnd, 90, 260) * 1000;
      const n = int(rnd, 40, 110);
      // Customers lost per euro: chosen so that the best price lies 15 to 35 % above today's.
      const per = Math.max(1, Math.round((n * 100) / (divRound(2 * price * int(rnd, 115, 135), 100) - price - variable)));
      const items = [
        cost('Dienstleister je Vertrag', variable, 'var', { fact: [variable - int(rnd, 2, 5) * 100, variable] }),
        cost('Büro und Fahrzeuge', fix, 'fix', { fact: [downTo(fix * 0.8, 1000), fix] }),
      ];
      const state = beState(rnd, price, items, n, { price: [null, null] }, { demand: { at: price, n, per } });
      const best = (list) => {
        let top = { result: -Infinity, price };
        for (let q = price; q <= price * 2; q += 100) {
          const { result } = breakEven({ ...state, price: q, items: list });
          if (result > top.result) top = { result, price: q };
        }
        return top;
      };
      const cheap = items.map((i) => ({ ...i, v: i.fact[0] }));
      return { state, items, now: breakEven(state).result, priceOnly: best(items), all: best(cheap) };
    }, (c) => c.now < -5000 && c.all.result > 15000 && c.all.result - Math.max(c.priceOnly.result, 0) > 8000);
    const target = Math.max(5000, downTo((Math.max(x.priceOnly.result, 0) + x.all.result * 2) / 3, 1000));
    const { state: s, items } = x;
    const docs = [
      doc('🧾', 'Kosten im Monat', [items[0].name, `${eur(items[0].v)}, verhandelbar bis ${eur(items[0].fact[0])}`], [items[1].name, `${eur(items[1].v)}, bei weniger Fläche ${eur(items[1].fact[0])}`]),
      doc('📈', 'Marktforschung', [`Verträge bei ${eur(s.price)}`, de(s.demand.n)], ['Je 1 € mehr', `${s.demand.per} ${s.demand.per === 1 ? 'Vertrag' : 'Verträge'} weniger`]),
    ];
    const state = { ...s, target, docs, wish: `So geht es nicht weiter. Ich brauche ${eur(target)} Gewinn.` };
    const solved = { ...state, price: x.all.price, items: items.map((i) => ({ ...i, v: i.fact[0] })) };
    return {
      state,
      vars: { ...beVars(solved, paket), start: eur(s.price), verlust: eur(-x.now), ziel: eur(target), varAlt: eur(items[0].v), fixAlt: eur(items[1].v), ergebnis: eur(x.all.result), weniger: s.demand.per },
      solution: [set('k0', items[0].fact[0]), set('k1', items[1].fact[0]), ...(x.all.price === s.price ? [] : [set('preis', x.all.price)]), SEND],
    };
  },

  /** Free capacity: extra orders below the full costs can still pay off. */
  zusatz(rnd) {
    const paket = pick(rnd, PACKAGES);
    const customers = shuffle(rnd, CUSTOMERS).slice(0, 4).map(([k]) => k);
    const x = until(() => {
      const price = int(rnd, 40, 80) * 100;
      const variable = divRound(price * int(rnd, 30, 45), 10000) * 100;
      const menge = int(rnd, 6, 14) * 10;
      const fix = downTo((price - variable) * menge * 0.95, 10000);
      const free = int(rnd, 4, 8) * 5;
      const full = variable + Math.round(fix / menge); // full costs of one contract
      const extras = customers.map((name, i) => ({ name, n: int(rnd, 2, 6) * 5, price: i === 0 ? variable - int(rnd, 1, 5) * 100 : i === 1 ? downTo(full - int(rnd, 2, 6) * 100, 100) : variable + int(rnd, 3, 20) * 100, on: false }));
      const combos = Array.from({ length: 16 }, (_, bits) => {
        const on = extras.filter((_e, i) => bits & (1 << i));
        return { bits, n: on.reduce((s, e) => s + e.n, 0), gain: on.reduce((s, e) => s + e.n * (e.price - variable), 0) };
      }).filter((c) => c.n <= free).sort((a, b) => b.gain - a.gain);
      return { price, variable, menge, fix, free, full, extras, best: combos[0], second: combos[1] };
    }, (c) => c.second && c.best.gain - c.second.gain >= 2000 && c.extras.slice(1).reduce((s, e) => s + e.n, 0) > c.free && (c.best.bits & 2) && c.best.bits !== 2 && c.extras.slice(1).every((e) => e.price < c.full && e.price > c.variable));
    const items = [cost('Lizenz je Vertrag', x.variable, 'var'), cost('Technik und Personal', x.fix, 'fix')];
    const base = x.menge * (x.price - x.variable) - x.fix;
    const target = downTo(base + x.best.gain, 1000);
    const docs = [costDoc(items), doc('👥', 'Team', ['Laufende Verträge', de(x.menge)], ['Preis je Vertrag und Monat', eur(x.price)], ['Das Team schafft insgesamt', `${x.menge + x.free} Verträge`])];
    const state = beState(rnd, x.price, items, x.menge, { price: eq(x.price), menge: eq(x.menge) }, { target, docs, capacity: x.menge + x.free, extras: x.extras, wish: `Wir haben noch Platz. Hol ${eur(target)} heraus!` });
    const chosen = x.extras.map((e, i) => i).filter((i) => x.best.bits & (1 << i));
    return {
      state,
      vars: { ...beVars(state, paket), ziel: eur(target), frei: x.free, kapazitaet: x.menge + x.free, voll: eur(x.full), gewaehlt: listed(chosen.map((i) => x.extras[i].name)), falle: x.extras[0].name, fallePreis: eur(x.extras[0].price), vorher: eur(base), plus: eur(x.best.gain) },
      solution: [...chosen.map((nr) => ({ type: 'extra', nr, on: true })), SEND],
    };
  },

  frei(rnd, task) {
    const paket = pick(rnd, PACKAGES);
    const price = int(rnd, 35, 70) * 100;
    const items = [cost('Lizenz je Vertrag', int(rnd, 8, 20) * 100, 'var', { fact: null }), cost('Technik und Personal', int(rnd, 10, 24) * 10000, 'fix', { fact: null })];
    if (task.reich) items.push(cost('Hotline je Vertrag', int(rnd, 2, 6) * 100, 'var', { fact: null }), cost('Miete', int(rnd, 3, 9) * 10000, 'fix', { fact: null }));
    const menge = int(rnd, 4, 12) * 10;
    const more = task.reich ? { extras: shuffle(rnd, CUSTOMERS).slice(0, 2).map(([name]) => ({ name, n: int(rnd, 2, 6) * 5, price: int(rnd, 10, 40) * 100, on: false })), capacity: menge + 40 } : {};
    const state = beState(rnd, price, items, menge, {}, { ...more, lim: { price: [0, 20000, 100], menge: [0, 300, 1] } });
    return { state, vars: beVars(state, paket), solution: [] };
  },
};

function beFault(rnd, fault) {
  const paket = pick(rnd, PACKAGES);
  const x = until(() => {
    const price = int(rnd, 35, 80) * 100;
    const items = [cost('Lizenz je Vertrag', int(rnd, 8, 16) * 100, 'var'), cost('Hotline je Vertrag', int(rnd, 3, 9) * 100, 'var'), cost('Miete', int(rnd, 3, 9) * 10000, 'fix'), cost('Server-Leasing', int(rnd, 20, 60) * 1000, 'fix')];
    const right = beState(rnd, price, items, 0, { price: eq(price) });
    const good = breakEven(right);
    let wrong = right;
    let fix;
    if (fault === 'runden') { wrong = { ...right, runden: 'ab' }; fix = { type: 'schwelle', teiler: 'db', runden: 'auf' }; }
    if (fault === 'teiler') { wrong = { ...right, teiler: 'preis' }; fix = { type: 'schwelle', teiler: 'db', runden: 'auf' }; }
    if (fault === 'art') { wrong = { ...right, items: items.map((i, k) => (k === 1 ? { ...i, kind: 'fix' } : i)) }; fix = { type: 'art', nr: 1, kind: 'var' }; }
    if (fault === 'jahr') { wrong = { ...right, items: items.map((i, k) => (k === 3 ? { ...i, v: i.v * 12, lim: [0, i.v * 15, 1000] } : i)) }; fix = set('k3', items[3].v); }
    if (fault === 'brutto') { wrong = { ...right, price: divRound(price * 119, 100) }; fix = set('preis', price); }
    return { price, items, good, wrong, fix, bad: breakEven(wrong) };
  }, (c) => c.good.be !== c.bad.be && divRound(c.good.fix * 100, c.good.db) % 100 !== 0 && c.good.db > 500 && c.good.be >= 20 && c.good.be <= 150);
  const menge = Math.ceil((x.good.be * 1.2) / 5) * 5;
  const facts = { price: eq(x.price), menge: eq(menge) };
  const docs = [
    fault === 'jahr'
      ? doc('🧾', 'Kosten', ...x.items.slice(0, 3).map((i) => [i.name, `${eur(i.v)}${i.truth === 'var' ? ' je Vertrag' : ' im Monat'}`]), [x.items[3].name, `${eur(x.items[3].v * 12)} im Jahr`])
      : costDoc(x.items),
    doc('🏷️', 'Preisliste', ['Preis je Vertrag und Monat, netto', eur(x.price)], ['Mit 19\u00a0% Umsatzsteuer (brutto)', eur(divRound(x.price * 119, 100))], ['Erwartete Kunden', `${menge} Verträge`]),
  ];
  // The month in which plan and reality contradicted each other.
  const probe = Math.min(x.good.be, x.bad.be ?? Infinity);
  const state = { ...x.wrong, menge, probe, facts, docs, lim: { price: [0, upTo(x.price * 2, 1000), 100], menge: [0, upTo(Math.max(menge, x.bad.be ?? 0) * 1.5, 50), 1] }, wish: 'Der Plan hat nicht zum Probemonat gepasst. Findest du den Fehler?' };
  state.given = deviations(state).map((d) => d.id);
  return {
    state,
    vars: {
      ...beVars(state, paket), beFalsch: x.bad.be === null ? 'nie' : de(x.bad.be), genau: quotient(x.good.fix, x.good.db), brutto: eur(divRound(x.price * 119, 100)),
      hotline: eur(x.items[1].v), jahr: eur(x.items[3].v * 12), monat: eur(x.items[3].v), dbFalsch: eur(x.bad.db), lizenz: eur(x.items[0].v),
    },
    solution: [x.fix, SEND],
  };
}

const KALK_FAULT_IDS = [...Object.keys(KALK_FAULTS), 'zwei'];

export function create(task, seed) {
  const rnd = createSeededRandom(seed);
  if (task.scene === 'kalk') {
    if (task.fault === 'rueckwaerts') return rueckFault(rnd);
    return KALK_FAULT_IDS.includes(task.fault) ? kalkFault(rnd, task.fault) : KALK_VARIANTS[task.variant](rnd);
  }
  if (task.scene === 'nutz') return task.fault ? nutzFault(rnd, task.fault) : NUTZ_VARIANTS[task.variant](rnd);
  return task.fault ? beFault(rnd, task.fault) : BE_VARIANTS[task.variant](rnd, task);
}

/** After the solution: the fault that was searched, if somebody builds it in again. */
const causes = (state) => deviations(state).filter((d) => state.given.includes(d.id)).map((d) => entry(d.id, 'warn', d.text, d.why));

export const lab = { create, apply, status, goals, causes };
