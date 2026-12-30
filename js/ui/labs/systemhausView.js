// View of the lab "Systemhaus" (since 2.24): shop scene, papers, a worksheet whose rows open for a look inside,
// and a bar at the bottom that always shows the result. The worksheet is rebuilt only when its structure changes;
// a value that is being dragged only updates the texts, so slider and keyboard keep the focus.

import { h } from '../dom.js';
import { s, numberField, selectField, choiceField, redraw } from './kit.js';
import {
  de, STEPS, NAMES, HOWS, basesFor, calculate, limits, eur, pct, rawText, contracts, days, quotient, utility, breakEven, demandAt, outcome, account, scorePoints,
} from '../../labs/systemhaus.js';

const SIGNS = { rabatt: '−', skonto: '−', bezug: '+', hk: '+', gewinn: '+', kskonto: '+', krabatt: '+' };
const LETTERS = ['A', 'B', 'C'];
const points = (n) => de(n / 100, 2);

// ---------------------------------------------------------------- scene

const HAIR = ['M30 34c0-20 40-20 40 0l-3 2c-2-12-32-12-34 0z', 'M28 52c-4-40 48-40 44 0l-5 0c2-26-36-26-34 0z', 'M32 30c2-14 34-14 36 0-12-6-24-6-36 0z', 'M30 36c-4-14 10-20 16-14 8-8 28 0 24 14-6-10-34-10-40 0z'];
const MOUTHS = { offen: 'M43 53h14', gut: 'M41 50c4 8 14 8 18 0', schlecht: 'M42 56c4-6 12-6 16 0' };

function shopPicture(face, mood) {
  return s('svg', { viewBox: '0 16 100 76', class: 'systemhaus-person', 'aria-hidden': 'true', focusable: 'false' },
    s('path', { d: 'M18 78c2-16 16-20 32-20s30 4 32 20z', class: 'systemhaus-shirt' }),
    s('circle', { cx: 50, cy: 40, r: 19, class: 'systemhaus-skin' }),
    s('path', { d: HAIR[face] ?? HAIR[0], class: 'systemhaus-hair' }),
    s('circle', { cx: 43, cy: 40, r: 2, class: 'systemhaus-ink' }), s('circle', { cx: 57, cy: 40, r: 2, class: 'systemhaus-ink' }),
    s('path', { d: MOUTHS[mood], class: 'systemhaus-mouth' }),
    s('rect', { x: 2, y: 76, width: 96, height: 14, rx: 3, class: 'systemhaus-counter' }));
}

// ---------------------------------------------------------------- worksheet rows

/** Rows of the worksheet; at most one is open. `build()` of an input row returns { els, update } for the inside. */
function worksheet(onOpen) {
  const rows = new Map();
  let open = null;
  const toggle = (id) => {
    open = open === id ? null : id;
    for (const r of rows.values()) r.show(r.id === open);
    if (open) onOpen(rows.get(id).el);
  };
  return {
    clear() { rows.clear(); },
    row({ id, sign = '', name, total = false, wide = false, build = null }) {
      const value = h('span', { class: 'systemhaus-value' });
      const sub = h('span', { class: `systemhaus-sub${wide ? ' is-block' : ''}` });
      const label = [h('span', { class: 'systemhaus-sign', 'aria-hidden': 'true', text: sign }), h('span', { class: 'systemhaus-name' }, h('span', { text: name }), ' ', sub), value];
      const row = { id, name };
      let inner = null;
      if (build) {
        const button = h('button', { type: 'button', class: 'systemhaus-line', id: `sys-row-${id}`, 'aria-expanded': 'false', onClick: () => toggle(id) }, label, h('span', { class: 'fold-chevron', 'aria-hidden': 'true' }));
        const panel = h('div', { class: 'systemhaus-panel', id: `sys-panel-${id}`, hidden: true });
        row.el = h('li', { class: `systemhaus-row is-input${total ? ' is-total' : ''}` }, button, panel);
        row.show = (on) => {
          button.setAttribute('aria-expanded', String(on));
          row.el.classList.toggle('is-open', on);
          if (on && !inner) { inner = build(); panel.append(...inner.els); }
          if (on) inner.update?.(); // other rows, undo or restart may have changed it while it was closed
          panel.hidden = !on;
        };
      } else {
        row.el = h('li', { class: `systemhaus-row${total ? ' is-total' : ''}` }, h('div', { class: 'systemhaus-line' }, label));
        row.show = () => {};
      }
      row.set = (text, small = '') => {
        value.textContent = text;
        sub.textContent = small;
        if (open === id) inner?.update?.();
      };
      rows.set(id, row);
      if (open === id) row.show(true);
      return row.el;
    },
    set(id, text, small) { rows.get(id)?.set(text, small); },
  };
}

export function mount(el, api) {
  const { mode } = api;
  const repair = mode === 'reparieren';
  const sheet = worksheet(intoView);
  const act = (action) => api.act(action);
  /** For radio buttons and lists: if the step is refused (log full), they are drawn again as the state is. */
  const choose = (action) => { if (!act(action)) { shape = null; update(); } };

  /** Number field for a field of the state in hundredths. */
  function field(id, name, get, { unit = '€', whole = false, slider = true } = {}) {
    const [min, max, step] = limits(api.state, id);
    const k = whole ? 1 : 100;
    const f = numberField({
      id: `sys-${id}`, label: name, value: get() / k, unit, min: min / k, max: max / k, step: step / k, slider, whole,
      // An entry that changes nothing (12,001) falls back to the value of the sheet.
      onChange: (value) => { if (!act({ type: 'set', field: id, value, merge: id })) f.set(get() / k); },
    });
    return { el: f.el, update: () => f.set(get() / k) };
  }

  // ---- frame ----
  const picture = h('div', { class: 'systemhaus-face' });
  const who = h('p', { class: 'systemhaus-who' });
  const bubble = h('p', { class: 'systemhaus-bubble' });
  const till = h('p', { class: 'systemhaus-till' });
  const paperSlot = h('div', { class: 'systemhaus-paperslot' });
  const papers = h('section', { class: 'systemhaus-papers', 'aria-label': 'Unterlagen', id: 'sys-papers', tabindex: '-1' },
    api.state.docs.map((d) => h('div', { class: 'systemhaus-paper' },
      h('h3', {}, h('span', { 'aria-hidden': 'true', text: `${d.icon} ` }), d.title),
      h('dl', {}, d.lines.map(([k, v]) => h('div', {}, h('dt', { text: k }), h('dd', { text: v })))))));
  const body = h('div', { class: 'systemhaus-body' });
  const reply = h('p', { class: 'systemhaus-reply', tabindex: '-1', hidden: true });
  const figures = h('div', { class: 'systemhaus-figures' });
  const drawer = h('div', { class: 'systemhaus-drawer', hidden: true });
  const papersButton = api.state.docs.length ? h('button', { type: 'button', class: 'button secondary', id: 'sys-papers-button', 'aria-expanded': 'false', 'aria-controls': 'sys-papers', onClick: () => fetchPapers(drawer.hidden) }, 'Unterlagen') : null;
  const send = h('button', { type: 'button', class: 'button', id: 'sys-send', onClick: () => handIn() });
  const bar = h('div', { class: 'systemhaus-bar', role: 'group', 'aria-label': 'Ergebnis' }, drawer, reply, figures, h('div', { class: 'systemhaus-buttons' }, papersButton, send));

  /** Brings the papers into the bar at the bottom and back, so nobody has to scroll to copy a number. */
  function fetchPapers(show) {
    if (show) paperSlot.style.minHeight = `${paperSlot.offsetHeight}px`;
    (show ? drawer : paperSlot).append(papers);
    if (!show) paperSlot.style.minHeight = '';
    drawer.hidden = !show;
    papersButton.setAttribute('aria-expanded', String(show));
    papersButton.textContent = show ? 'Einklappen' : 'Unterlagen';
  }

  /** Scrolls an opened row between the header and the bar, which cover most of the screen in landscape. */
  function intoView(row) {
    const top = document.querySelector('.app-header')?.getBoundingClientRect().bottom ?? 0;
    const box = row.getBoundingClientRect();
    // Papers and a refusal together leave too little room on a low screen: the field that was just opened goes first.
    const first = row.querySelector('.systemhaus-panel :is(input, select, button)')?.getBoundingClientRect();
    if (!drawer.hidden && first && first.bottom - box.top > bar.getBoundingClientRect().top - top) fetchPapers(false);
    const below = box.bottom - bar.getBoundingClientRect().top;
    if (box.top < top || below > 0) window.scrollBy(0, Math.min(box.top - top, Math.max(below, 0)));
  }

  function handIn() {
    const { state } = api;
    const done = state.scene === 'nutz' ? act({ type: 'zuschlag', nr: utility(state).winners[0] }) : act({ type: 'abgeben' });
    if (done) answer();
  }
  function answer() {
    // The pressed button is disabled now, without this the focus would fall back to the top of the page. The focus also
    // reads the answer out; the frame announces the goals. Without a goal it would say the answer again: only the money is new.
    const said = outcome(api.state);
    if (said.kind !== 'gut' || api.mode === 'frei') api.say(said.money ? till.textContent : '');
    reply.focus({ preventScroll: true });
  }

  if (papersButton) paperSlot.append(papers);
  el.append(h('div', { class: 'systemhaus' },
    h('section', { class: 'systemhaus-scene', 'aria-label': 'Im Laden' }, picture, h('div', {}, who, bubble, till)),
    paperSlot, body, bar));

  const view = { kalk: kalkView, nutz: nutzView, be: beView }[api.state.scene]();
  let shape = null;
  let mood = null;

  function update() {
    const { state } = api;
    const said = outcome(state);
    if (`${said.wer} ${said.kind}` !== mood) {
      mood = `${said.wer} ${said.kind}`;
      const boss = said.wer === 'Chefin';
      who.textContent = boss ? 'Deine Chefin' : `${said.wer}, ${state.kunde}`;
      picture.replaceChildren(shopPicture(boss ? 0 : state.face, said.kind));
      picture.className = `systemhaus-face is-${said.kind}`;
    }
    bubble.textContent = `„${said.text}“`;
    // The answer belongs to what was handed in: any change of the sheet takes it away.
    reply.hidden = said.kind === 'offen';
    reply.className = `systemhaus-reply is-${said.kind}`;
    reply.textContent = `${said.kind === 'gut' ? '✓' : '✗'} ${said.wer}: „${said.text}“`;
    till.textContent = `Kontostand: ${eur(account(state))}`;
    till.classList.toggle('is-minus', account(state) < state.konto);
    const next = view.shape(state);
    if (next !== shape) {
      shape = next;
      sheet.clear();
      redraw(body, view.build(state));
    }
    view.update(state);
  }

  const figure = (label, value, extra = '') => h('div', { class: `systemhaus-figure${extra}` }, h('span', { class: 'systemhaus-figure-label', text: label }), h('strong', { text: value }));

  // ---------------------------------------------------------------- calculation

  function kalkView() {
    const { short } = api.state;
    const mix = h('div', { class: 'systemhaus-mix' });
    const formula = (id) => {
      const { state } = api;
      const r = calculate(state);
      const { base, how } = state.m[id];
      const p = state.v[id];
      const part = { vom: `× ${pct(p)}`, im: `÷ ${pct(10000 - p)} × ${pct(p)}`, auf: `÷ ${pct(10000 + p)} × ${pct(p)}` }[how];
      return `${NAMES[base]} ${eur(r[base])} ${part} = ${eur(r[id])}`;
    };

    /** Inside of a percentage row: value, formula, and the way it is calculated. */
    function percentPanel(id) {
      const f = limits(api.state, id) ? field(id, `${NAMES[id]} in Prozent`, () => api.state.v[id], { unit: '%' }) : null;
      const text = h('p', { class: 'systemhaus-formula' });
      const way = h('div', {});
      const wayBox = short ? null : h('details', { class: 'systemhaus-way', open: repair }, h('summary', {}, 'Rechenweg ändern'), way);
      let shown = null;
      return {
        els: [f?.el, text, wayBox].filter(Boolean),
        update() {
          f?.update();
          const { state } = api;
          text.textContent = formula(id);
          const { base, how } = state.m[id];
          const key = `${base}|${how}|${state.v[id]}`;
          if (short || key === shown) return;
          shown = key;
          const p = state.v[id];
          const share = { vom: pct(10000), im: pct(10000 - p), auf: pct(10000 + p) };
          redraw(way,
            selectField({ id: `sys-base-${id}`, label: 'Gerechnet wird von', value: base, options: basesFor(state.dir, id).map((b) => ({ value: b, label: NAMES[b] })), onChange: (b) => choose({ type: 'weg', row: id, base: b, how }) }),
            choiceField({ name: `sys-how-${id}`, label: 'Dieser Betrag entspricht', value: how, options: HOWS.map((x) => ({ value: x, label: `${share[x]} ${x} Hundert` })), onChange: (x) => choose({ type: 'weg', row: id, base, how: x }) }));
        },
      };
    }

    const amountPanel = (id, name, hint) => () => {
      const f = field(id, name, () => (api.state.v[id]));
      return { els: [f.el, h('p', { class: 'small muted', text: hint })], update: f.update };
    };

    function priceRow(state, price) {
      if (price === 'list' && state.dir !== 'rueck' && !short) return sheet.row({ id: 'list', name: NAMES.list, total: true, build: amountPanel('list', NAMES.list, 'Preis aus der Liste des Lieferanten, netto, ohne jeden Abzug.') });
      if (price === 'lvp' && state.dir !== 'vor') return sheet.row({ id: 'lvp', sign: '=', name: `${NAMES.lvp} (netto)`, total: true, build: amountPanel('vk', NAMES.lvp, 'Preis, der auf dem Angebot steht. Rabatt und Skonto gehen davon noch ab.') });
      return sheet.row({ id: price, sign: price === 'list' || (short && price === 'ep') ? '' : '=', name: price === 'lvp' ? `${NAMES.lvp} (netto)` : NAMES[price], total: true });
    }

    function build(state) {
      const visible = short ? STEPS.slice(3, 5) : STEPS;
      const items = [priceRow(state, visible[0].from)];
      for (const { id, to } of visible) {
        const plain = id === 'gewinn' && state.dir === 'diff';
        items.push(sheet.row({ id, sign: SIGNS[id], name: NAMES[id], build: plain ? null : id === 'bezug' ? amountPanel('bezug', NAMES.bezug, 'Fracht, Verpackung, Versicherung: ein fester Betrag, keine Prozente.') : () => percentPanel(id) }));
        items.push(priceRow(state, to));
      }
      return [
        state.suppliers ? suppliers(state) : null,
        h('section', { class: 'systemhaus-sheet', 'aria-labelledby': 'sys-sheet-title' },
          h('h2', { id: 'sys-sheet-title', text: 'Kalkulationsblatt' }),
          state.fixed || short ? null : choiceField({
            name: 'sys-dir', label: 'Rechenrichtung', value: state.dir,
            options: [{ value: 'vor', label: '↓ Vorwärts' }, { value: 'rueck', label: '↑ Rückwärts' }, { value: 'diff', label: '↕ Differenz' }],
            onChange: (dir) => choose({ type: 'richtung', dir }),
          }),
          mix,
          h('ol', { class: 'systemhaus-rows' }, items)),
      ];
    }

    function suppliers(state) {
      return h('section', { class: 'systemhaus-suppliers', 'aria-label': 'Lieferanten' }, state.suppliers.map((x, nr) => h('button', {
        type: 'button', class: 'systemhaus-supplier', id: `sys-supplier-${nr}`, 'aria-pressed': String(nr === state.supplier), onClick: () => act({ type: 'lieferant', nr }),
      }, h('strong', { text: `${nr === state.supplier ? '✓ ' : ''}${x.name}` }),
      h('span', { text: `${eur(x.list)}, ${pct(x.rabatt)} Rabatt, ${pct(x.skonto)} Skonto, Fracht ${eur(x.bezug)}` }), h('span', { text: `Lieferzeit: ${days(x.tage)}` }))));
    }

    /** What the price consists of. */
    function drawMix(r) {
      const parts = [['Einkauf', r.ep], ['Kosten', r.hk], ['Gewinn', r.gewinn], ['Nachlässe', r.lvp - r.bvp]];
      const ok = r.lvp > 0 && parts.every(([, x]) => x >= 0);
      mix.replaceChildren(...(ok ? [
        h('div', { class: 'systemhaus-stack', 'aria-hidden': 'true' }, parts.map(([, x], i) => (x ? h('span', { class: `systemhaus-part part-${i}`, style: `flex-grow:${x}` }) : null))),
        h('p', { class: 'small muted', text: 'Anteile am Listenverkaufspreis, gerundet:' }),
        h('ul', { class: 'systemhaus-legend' }, parts.map(([name, x], i) => h('li', {}, h('span', { class: `systemhaus-key part-${i}`, 'aria-hidden': 'true' }), `${name} ${de((x / r.lvp) * 100)}\u00a0%`))),
      ] : [h('p', { class: 'small', text: r.gewinn < 0 ? 'Der Preis deckt gerade nicht einmal die Kosten.' : 'Noch kein Preis, also auch keine Anteile.' })]));
    }

    return {
      shape: (state) => `${state.dir}|${state.supplier ?? ''}`,
      build,
      update(state) {
        const r = calculate(state);
        for (const [k, x] of Object.entries(r)) {
          if (k === 'gewinnPct') continue;
          const small = k in state.m ? pct(state.v[k]) : k === 'gewinn' && r.gewinnPct !== null ? pct(r.gewinnPct) : '';
          sheet.set(k, eur(x), small);
        }
        drawMix(r);
        figures.replaceChildren(
          state.dir === 'rueck' ? figure('Höchster Einkaufspreis', eur(r.list)) : figure('Angebot (netto)', eur(r.lvp)),
          figure('Geplanter Gewinn', eur(r.gewinn), r.gewinn < 0 ? ' is-minus' : ''));
        send.textContent = state.sent ? 'Abgegeben' : 'Angebot abgeben';
        send.disabled = state.sent;
      },
    };
  }

  // ---------------------------------------------------------------- utility analysis

  function nutzView() {
    const pointsOf = (state, k) => scorePoints(state.offers.map((o) => o.raw[k]), state.crit[k].less);

    function criterionPanel(k) {
      const { state } = api;
      const c = state.crit[k];
      const f = numberField({
        id: `sys-w${k}`, label: `Gewicht für ${c.name}`, value: c.w, unit: '%', min: 0, max: 100, step: 1, slider: true, whole: true,
        onChange: (value) => { if (!act({ type: 'gewicht', nr: k, value, merge: `gewicht-${k}` })) f.set(api.state.crit[k].w); },
      });
      const table = h('table', { class: 'systemhaus-table' });
      const choice = h('div', {});
      let shown = null;
      return {
        els: [f.el, h('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': `Punkte für ${c.name}` }, table), choice],
        update() {
          const now = api.state.crit[k];
          f.set(now.w);
          const p = pointsOf(api.state, k);
          table.replaceChildren(
            h('thead', {}, h('tr', {}, ['Angebot', c.name, 'Punkte'].map((t) => h('th', { scope: 'col', text: t })))),
            h('tbody', {}, api.state.offers.map((o, i) => h('tr', {}, h('th', { scope: 'row', text: `${LETTERS[i]} ${o.name}` }), h('td', { text: rawText(now, o.raw[k]) }), h('td', { text: String(p[i]) })))));
          if (shown === now.less) return;
          shown = now.less;
          redraw(choice, choiceField({
            name: `sys-less-${k}`, label: '10 Punkte bekommt', value: now.less ? 'klein' : 'gross',
            options: [{ value: 'klein', label: 'der kleinste Wert' }, { value: 'gross', label: 'der größte Wert' }], onChange: (v) => choose({ type: 'punkte', nr: k, less: v === 'klein' }),
          }));
        },
      };
    }

    function offerPanel(i) {
      const list = h('ul', { class: 'systemhaus-parts' });
      const must = api.state.muss ? h('p', { class: 'systemhaus-must' }) : null;
      const out = api.state.muss ? h('button', { type: 'button', class: 'button secondary', id: `sys-out-${i}`, onClick: () => act({ type: 'raus', nr: i, out: !api.state.offers[i].out }) }) : null;
      const order = h('button', { type: 'button', class: 'button', id: `sys-order-${i}`, onClick: () => { if (act({ type: 'zuschlag', nr: i })) answer(); } });
      return {
        els: [list, must, h('div', { class: 'button-row' }, out, api.state.flip ? null : order)].filter(Boolean),
        update() {
          const { state } = api;
          const o = state.offers[i];
          list.replaceChildren(...state.crit.map((c, k) => {
            const p = pointsOf(state, k)[i];
            return h('li', {}, `${c.name}: ${p} ${p === 1 ? 'Punkt' : 'Punkte'} × ${c.w}\u00a0% = ${points(p * c.w)}`);
          }));
          if (must) {
            must.textContent = `${o.muss ? '✓ Erfüllt' : '✗ Nicht erfüllt'}: ${state.muss}`;
            out.textContent = o.out ? 'Wieder aufnehmen' : 'Aus der Wertung nehmen';
          }
          order.textContent = state.order === i ? 'Hat den Zuschlag' : 'Zuschlag geben';
          order.disabled = o.out || state.order === i;
        },
      };
    }

    return {
      shape: () => 'nutz',
      build: (state) => [
        h('section', { class: 'systemhaus-sheet', 'aria-labelledby': 'sys-crit-title' },
          h('h2', { id: 'sys-crit-title', text: 'Kriterien und Gewichte' }),
          h('ol', { class: 'systemhaus-rows' }, state.crit.map((c, k) => sheet.row({ id: `c${k}`, name: c.name, wide: true, build: () => criterionPanel(k) })), sheet.row({ id: 'summe', name: 'Summe der Gewichte', total: true }))),
        h('section', { class: 'systemhaus-sheet', 'aria-labelledby': 'sys-offer-title' },
          h('h2', { id: 'sys-offer-title', text: 'Angebote' }),
          h('ol', { class: 'systemhaus-rows' }, state.offers.map((o, i) => sheet.row({ id: `o${i}`, sign: LETTERS[i], name: o.name, build: () => offerPanel(i) })))),
      ],
      update(state) {
        const u = utility(state);
        state.crit.forEach((c, k) => sheet.set(`c${k}`, `${c.w}\u00a0%`, `Punkte ${u.points[k].map((p, i) => `${LETTERS[i]}\u00a0${p}`).join(', ')}`));
        sheet.set('summe', `${u.sum}\u00a0%`, !repair && u.sum !== 100 ? '✗ muss 100\u00a0% sein' : '');
        state.offers.forEach((o, i) => sheet.set(`o${i}`, points(u.totals[i]), o.out ? 'ausgeschieden' : u.winners.includes(i) ? '★ vorn' : ''));
        figures.replaceChildren(...state.offers.map((o, i) => h('div', { class: `systemhaus-figure is-bar${u.winners.includes(i) ? ' is-first' : ''}${o.out ? ' is-out' : ''}` },
          h('span', { class: 'systemhaus-figure-label', text: `${u.winners.includes(i) ? '★ ' : ''}${o.name}` }),
          h('strong', { text: o.out ? 'raus' : points(u.totals[i]) }),
          h('span', { class: 'systemhaus-meter', 'aria-hidden': 'true' }, h('span', { style: `width:${Math.min(100, u.totals[i] / 10)}%` })))));
        const [first] = u.winners;
        const clear = u.winners.length === 1;
        send.hidden = Boolean(state.flip);
        send.textContent = !clear ? (u.winners.length ? 'Gleichstand' : 'Kein Angebot') : state.order === first ? 'Zuschlag erteilt' : `Zuschlag: ${state.offers[first].name}`;
        send.disabled = !clear || state.order === first;
      },
    };
  }

  // ---------------------------------------------------------------- break-even

  function beView() {
    const chart = h('div', { class: 'systemhaus-chart' });
    const text = h('p', { class: 'systemhaus-formula' });

    function costPanel(k) {
      const x = api.state.items[k];
      const f = field(`k${k}`, x.name, () => api.state.items[k].v);
      return {
        els: [f.el, choiceField({
          name: `sys-kind-${k}`, label: 'Kostenart', value: x.kind,
          options: [{ value: 'fix', label: 'fix, je Monat' }, { value: 'var', label: 'variabel, je Vertrag' }], onChange: (kind) => choose({ type: 'art', nr: k, kind }),
        })],
        update: f.update,
      };
    }

    function thresholdPanel() {
      const way = h('div', {});
      let shown = null;
      return {
        els: [text, way],
        update() {
          const { teiler, runden } = api.state;
          const key = `${teiler}|${runden}`;
          if (key === shown) return;
          shown = key;
          redraw(way,
            choiceField({ name: 'sys-teiler', label: 'Fixkosten geteilt durch', value: teiler, options: [{ value: 'db', label: 'Deckungsbeitrag' }, { value: 'preis', label: 'Preis' }], onChange: (x) => choose({ type: 'schwelle', teiler: x, runden }) }),
            choiceField({ name: 'sys-runden', label: 'Ergebnis', value: runden, options: [{ value: 'auf', label: 'aufrunden' }, { value: 'ab', label: 'abrunden' }], onChange: (x) => choose({ type: 'schwelle', teiler, runden: x }) }));
        },
      };
    }

    function build(state) {
      const costs = (kind, sign) => state.items.map((x, k) => (x.kind === kind ? sheet.row({ id: `k${k}`, sign, name: x.name, build: () => costPanel(k) }) : null)).filter(Boolean);
      return [
        h('section', { class: 'systemhaus-sheet', 'aria-label': 'Diagramm' }, h('h2', { text: 'Gewinnschwelle im Bild' }), chart),
        h('section', { class: 'systemhaus-sheet', 'aria-labelledby': 'sys-plan-title' },
          h('h2', { id: 'sys-plan-title', text: 'Plan für einen Monat' }),
          h('ol', { class: 'systemhaus-rows' },
            sheet.row({ id: 'preis', name: 'Preis je Vertrag', build: () => { const f = field('preis', 'Preis je Vertrag (netto)', () => api.state.price); return { els: [f.el], update: f.update }; } }),
            costs('var', '−'),
            sheet.row({ id: 'db', sign: '=', name: 'Deckungsbeitrag je Vertrag', total: true }),
            costs('fix', '+'),
            sheet.row({ id: 'fix', sign: '=', name: 'Fixkosten', total: true }),
            sheet.row({ id: 'be', name: 'Gewinnschwelle', total: true, build: thresholdPanel }),
            sheet.row({ id: 'menge', name: state.demand ? 'Verträge bei diesem Preis' : 'Erwartete Verträge', build: state.demand ? null : () => { const f = field('menge', 'Erwartete Verträge', () => api.state.menge, { unit: '', whole: true }); return { els: [f.el], update: f.update }; } }),
            sheet.row({ id: 'result', sign: '=', name: 'Ergebnis im Monat', total: true }))),
        state.extras ? h('section', { class: 'systemhaus-sheet', 'aria-labelledby': 'sys-extra-title' },
          h('h2', { id: 'sys-extra-title', text: 'Anfragen für Zusatzaufträge' }),
          state.extras.map((x, nr) => h('button', { type: 'button', class: 'systemhaus-supplier', id: `sys-extra-${nr}`, onClick: () => act({ type: 'extra', nr, on: !api.state.extras[nr].on }) })),
          h('p', { class: 'small', id: 'sys-capacity' })) : null,
      ];
    }

    return {
      shape: (state) => state.items.map((x) => x.kind).join(),
      build,
      update(state) {
        const plan = breakEven(state);
        const divisor = state.teiler === 'preis' ? state.price : plan.db;
        text.textContent = plan.be === null ? 'Der Deckungsbeitrag ist nicht positiv. Die Fixkosten werden nie gedeckt.'
          : `${eur(plan.fix)} ÷ ${eur(divisor)} ${plan.fix * 100 % divisor ? '≈' : '='} ${quotient(plan.fix, divisor)}, ${state.runden === 'auf' ? 'aufgerundet' : 'abgerundet'} ${de(plan.be)}`;
        state.items.forEach((x, k) => sheet.set(`k${k}`, eur(x.v), x.kind === 'fix' ? 'fix' : 'variabel'));
        sheet.set('preis', eur(state.price));
        sheet.set('db', eur(plan.db));
        sheet.set('fix', eur(plan.fix));
        sheet.set('be', plan.be === null ? 'nie' : contracts(plan.be));
        sheet.set('menge', de(demandAt(state)));
        sheet.set('result', eur(plan.result), plan.extra ? 'mit Zusatzaufträgen' : '');
        if (state.extras) {
          state.extras.forEach((x, nr) => {
            const button = body.querySelector(`#sys-extra-${nr}`);
            button.setAttribute('aria-pressed', String(x.on));
            button.replaceChildren(h('strong', { text: `${x.on ? '✓ ' : ''}${x.name}` }), h('span', { text: `${x.n} Verträge zu je ${eur(x.price)}` }), h('span', { text: x.on ? 'Angenommen' : 'Antippen zum Annehmen' }));
          });
          const used = demandAt(state) + state.extras.reduce((sum, x) => sum + (x.on ? x.n : 0), 0);
          body.querySelector('#sys-capacity').textContent = `Belegt: ${de(used)} von ${de(state.capacity)} Verträgen, die das Team schafft.`;
        }
        drawChart(state, plan);
        figures.replaceChildren(figure('Gewinnschwelle', plan.be === null ? 'nie' : contracts(plan.be)), figure('Ergebnis', eur(plan.result), plan.result < 0 ? ' is-minus' : ''));
        send.textContent = state.sent ? 'Vorgelegt' : 'Plan vorlegen';
        send.disabled = state.sent;
      },
      resize: () => drawChart(api.state, breakEven(api.state)),
    };

    /** Revenue and total cost against the quantity. The width follows the screen, so the text keeps its size. */
    function drawChart(state, plan) {
      const W = Math.min(720, Math.max(230, chart.clientWidth || 320));
      const H = 230;
      const left = 8;
      const right = W - 74;
      const top = 22;
      const bottom = H - 40;
      const menge = plan.menge;
      const far = plan.be !== null && plan.be > Math.max(menge, 1) * 5;
      const maxX = Math.max(10, menge * 1.3, plan.be !== null && !far ? plan.be * 1.3 : 0);
      const income = (n) => n * state.price;
      const cost = (n) => plan.fix + n * plan.variable;
      const maxY = Math.max(1, income(maxX), cost(maxX));
      const x = (n) => left + ((right - left) * n) / maxX;
      const y = (c) => bottom - ((bottom - top) * c) / maxY;
      const cross = plan.db > 0 ? plan.fix / plan.db : Infinity;
      const area = (from, to, cls) => (to > from ? s('path', { class: cls, d: `M${x(from)} ${y(income(from))}L${x(to)} ${y(income(to))}L${x(to)} ${y(cost(to))}L${x(from)} ${y(cost(from))}z` }) : null);
      const line = (f, cls) => s('path', { class: cls, d: `M${x(0)} ${y(f(0))}L${x(maxX)} ${y(f(maxX))}` });
      // Labels at the line ends, at least 15 px apart.
      const ends = [['Erlöse', y(income(maxX))], ['Kosten', y(cost(maxX))], ['Fixkosten', y(plan.fix)]].sort((a, b) => a[1] - b[1]);
      for (let i = 1; i < 3; i += 1) ends[i][1] = Math.max(ends[i][1], ends[i - 1][1] + 15);
      for (let i = 2, limit = bottom; i >= 0; i -= 1, limit = ends[i + 1][1] - 15) ends[i][1] = Math.min(ends[i][1], limit);
      const inside = plan.be !== null && !far;
      const beText = plan.be === null ? 'nie' : de(plan.be);
      const anchor = (px) => (px < 60 ? 'start' : px > right - 30 ? 'end' : 'middle');
      const own = plan.result - plan.extra;
      const label = `Diagramm: Erlöse und Kosten bis ${contracts(Math.round(maxX))}. Gewinnschwelle: ${beText}. Bei ${contracts(menge, 'Verträgen')} ${own ? `${own < 0 ? 'Verlust' : 'Gewinn'} von ${eur(Math.abs(own))}` : 'weder Gewinn noch Verlust'}${state.extras?.some((x) => x.on) ? ' ohne die Zusatzaufträge' : ''}.`;
      chart.replaceChildren(
        s('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': label },
          area(0, Math.min(cross, maxX), 'systemhaus-loss'), area(cross, maxX, 'systemhaus-gain'),
          s('path', { class: 'systemhaus-axis', d: `M${left} ${top - 8}V${bottom}H${right}` }),
          line(() => plan.fix, 'systemhaus-fix'), line(cost, 'systemhaus-cost'), line(income, 'systemhaus-income'),
          s('path', { class: 'systemhaus-menge', d: `M${x(menge)} ${top}V${bottom}` }),
          s('text', { x: x(menge), y: top - 8, 'text-anchor': anchor(x(menge)), text: `Plan: ${de(menge)}` }),
          inside ? [
            s('path', { class: 'systemhaus-drop', d: `M${x(plan.be)} ${y(income(plan.be))}V${bottom}` }),
            s('circle', { class: 'systemhaus-dot', cx: x(plan.be), cy: y(income(plan.be)), r: 6 }),
            s('text', { class: 'is-strong', x: x(plan.be), y: bottom + 16, 'text-anchor': anchor(x(plan.be)), text: `Schwelle: ${beText}` }),
          ] : s('text', { class: 'is-strong', x: left, y: bottom + 16, text: plan.be === null ? 'Schwelle: nie erreicht' : `Schwelle: ${beText}, weit rechts →` }),
          s('text', { x: right, y: bottom + 32, 'text-anchor': 'end', text: 'Verträge →' }),
          ends.map(([name, py]) => s('text', { x: right + 6, y: py + 4, text: name }))),
        h('p', { class: 'small systemhaus-caption' }, h('span', { class: 'systemhaus-key is-loss', 'aria-hidden': 'true' }), 'Verlust ', h('span', { class: 'systemhaus-key is-gain', 'aria-hidden': 'true' }), `Gewinn${state.extras ? '. Zusatzaufträge sind hier nicht eingezeichnet.' : ''}`));
    }
  }

  update();
  const observer = view.resize && 'ResizeObserver' in window ? new ResizeObserver(() => view.resize()) : null;
  observer?.observe(body);
  return { update, destroy: () => observer?.disconnect() };
}
