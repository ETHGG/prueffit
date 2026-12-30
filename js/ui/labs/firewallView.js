// View of the firewall lab (since 2.24): network with three zones, test packet, rule list with editor.
// The way of a test packet is always computed from the current rules (connect() of the lab), never stored.

import { h } from '../dom.js';
import { s, redraw, intoSight, openedIntoSight, watchPress, selectField, choiceField } from './kit.js';
import {
  MAX_RULES, ZONES, SERVICES, RULE_SERVICES, ACTIONS, connect, explain, idleReason, objectName, objectsOf, packetText, ruleService, serviceText,
} from '../../labs/firewall.js';

const STEP_MS = 550;
const FULL = `Mehr als ${MAX_RULES} Regeln passen hier nicht hinein. Lösche zuerst eine.`;
const MISS = { off: 'ausgeschaltet', src: 'Quelle passt nicht', dst: 'Ziel passt nicht', svc: 'Dienst passt nicht' };
const missText = (miss, rule) => (miss === 'side' ? `gilt nur für ${rule.side === 'rep' ? 'Antworten (Quellport)' : 'Anfragen (Zielport)'}` : MISS[miss]);

const PICTURES = {
  pc: () => [s('rect', { x: 3, y: 4, width: 18, height: 12, rx: 1.5 }), s('path', { d: 'M8 20h8M12 16v4' })],
  server: () => [s('rect', { x: 4, y: 3, width: 16, height: 8, rx: 1.5 }), s('rect', { x: 4, y: 13, width: 16, height: 8, rx: 1.5 }), s('path', { d: 'M8 7h.01M8 17h.01M12 7h4M12 17h4' })],
  db: () => [s('ellipse', { cx: 12, cy: 6, rx: 8, ry: 3 }), s('path', { d: 'M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3' })],
  mail: () => [s('rect', { x: 3, y: 5, width: 18, height: 14, rx: 1.5 }), s('path', { d: 'M3 7l9 7 9-7' })],
  printer: () => [s('path', { d: 'M7 9V3h10v6M7 17H4V9h16v8h-3' }), s('rect', { x: 7, y: 14, width: 10, height: 7 })],
  camera: () => [s('rect', { x: 3, y: 7, width: 13, height: 10, rx: 1.5 }), s('path', { d: 'M16 11l5-3v8l-5-3' })],
  cloud: () => [s('path', { d: 'M7 19a4.5 4.5 0 0 1-.5-9A6 6 0 0 1 18 9a5 5 0 0 1-1 10z' })],
};
const picture = (look) => s('svg', { viewBox: '0 0 24 24', class: 'firewall-pic', 'aria-hidden': 'true', focusable: 'false' }, PICTURES[look]());
const bricks = () => s('svg', { viewBox: '0 0 60 30', class: 'firewall-bricks', 'aria-hidden': 'true', focusable: 'false' },
  [[0, 0], [20, 0], [40, 0], [-10, 10], [10, 10], [30, 10], [50, 10], [0, 20], [20, 20], [40, 20]].map(([x, y]) => s('rect', { x: x + 0.75, y: y + 0.75, width: 18.5, height: 8.5, rx: 1 })));

export function mount(el, api) {
  const ui = { from: 'net', to: 'web', svc: 'https', test: null, phase: 0, step: null, timer: null, open: null, draft: null };
  const press = watchPress(el);
  const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const find = (key) => el.querySelector(`[data-key="${key}"]`);
  const button = (key, text, onClick, cls = 'button secondary', attrs = {}) => h('button', { type: 'button', class: cls, 'data-key': key, onClick, ...attrs }, text);

  // ---- test packet ----
  const way = () => ui.test && connect(api.state, ui.test);
  const legs = (c) => [c.req, c.rep].filter(Boolean);
  /** Rows the packet passes: all rules up to the deciding one, or the fixed end. */
  const stops = (w) => (w.hit < 0 ? w.steps.length + 1 : w.steps.length);
  function halt() {
    clearInterval(ui.timer);
    ui.timer = null;
    ui.step = null;
  }
  const settle = () => { halt(); if (ui.test) ui.phase = Math.max(0, legs(way()).length - 1); };

  function send() {
    halt();
    ui.test = { src: ui.from, dst: ui.to, svc: ui.svc };
    ui.phase = 0;
    ui.open = null;
    if (calm() || way().local) finish();
    else {
      ui.step = 0;
      ui.timer = setInterval(tick, STEP_MS);
      draw();
    }
    intoSight(el.querySelector('.firewall-rules'));
    intoSight(el.querySelector('.firewall-result'));
  }
  const verdict = (c) => (c.ok ? 'Verbindung klappt' : c.req?.allow ? 'Antwort kommt nicht zurück' : 'Paket kommt nicht an');
  function finish() {
    settle();
    draw();
    intoSight(el.querySelector('.firewall-result'));
    const c = way();
    api.say(`${packetText(api.state, ui.test)}: ${verdict(c)}. ${explain(api.state, c)}`);
  }
  function tick() {
    if (press.down) return;
    const all = legs(way());
    ui.step += 1;
    if (ui.step < stops(all[ui.phase])) { mark(); return; } // only classes change, so nothing jumps
    if (ui.phase + 1 < all.length) { ui.phase += 1; ui.step = 0; draw(); return; }
    finish();
  }
  /** Shows how far the packet has come; ui.step null: at the end of its way. */
  function mark() {
    if (!ui.test || way().local) return;
    const w = legs(way())[ui.phase];
    const at = ui.step ?? stops(w) - 1;
    const end = w.hit < 0 ? api.state.rules.length : w.hit;
    [...el.querySelectorAll('.firewall-row')].forEach((row, i) => {
      row.classList.toggle('is-here', i === at);
      row.classList.toggle('is-hit', i === at && i === end);
      row.classList.toggle('is-later', i > at);
      if (i === at && ui.step) intoSight(row); // a long list: the page follows the packet
    });
  }

  // ---- network ----
  function choose(id) {
    if (id === ui.from) ui.from = null;
    else if (id === ui.to) ui.to = null;
    else if (!ui.from) ui.from = id;
    else ui.to = id;
    halt();
    ui.test = null; // the shown way would belong to another packet
    draw();
    api.say(ui.from && ui.to ? `Testpaket von ${objectName(api.state, ui.from)} nach ${objectName(api.state, ui.to)}.` : `Wähle ${ui.from ? 'das Ziel' : 'die Quelle'}.`);
  }
  function zone(id) {
    return h('div', { class: `firewall-zone is-${id}`, role: 'group', 'aria-label': ZONES[id] },
      id === 'wan' ? null : h('p', { class: 'firewall-zonename', 'aria-hidden': 'true', text: ZONES[id] }),
      api.state.hosts.filter((x) => x.zone === id).map((x) => {
        const role = x.id === ui.from ? 'Von' : x.id === ui.to ? 'Nach' : null;
        return h('button', { type: 'button', class: `firewall-host${role ? ' is-picked' : ''}`, 'data-key': `host-${x.id}`, 'aria-pressed': role ? 'true' : 'false', onClick: () => choose(x.id) },
          picture(x.look), h('span', { class: 'firewall-hostname', text: x.name }), role ? h('span', { class: 'firewall-role', text: role }) : null);
      }));
  }
  function network() {
    const { stateful, free } = api.state;
    return h('section', { class: 'card firewall-card', 'aria-label': 'Netz und Testpaket' },
      h('div', { class: 'firewall-map' },
        zone('wan'),
        h('div', { class: 'firewall-wall' }, bricks(), h('p', {}, h('strong', { text: 'Firewall' }), ' ',
          h('span', { text: stateful ? 'merkt sich Verbindungen (stateful)' : 'Paketfilter, merkt sich nichts (zustandslos)' }))),
        zone('lan'), zone('dmz')),
      free ? choiceField({
        name: 'firewall-tracking', label: 'Art der Firewall', value: stateful ? 'yes' : 'no',
        options: [{ value: 'yes', label: 'merkt sich Verbindungen' }, { value: 'no', label: 'merkt sich nichts' }],
        onChange: (v) => { if (!api.act({ type: 'tracking', on: v === 'yes' })) draw(); },
      }) : null,
      h('p', { class: 'firewall-packet', text: ui.from && ui.to ? `Testpaket: ${objectName(api.state, ui.from)} → ${objectName(api.state, ui.to)}` : `Tippe im Plan ${ui.from ? 'das Ziel' : 'die Quelle'} an.` }),
      selectField({
        id: 'firewall-test-svc', label: 'Dienst des Testpakets', value: ui.svc, options: Object.keys(SERVICES).map((x) => ({ value: x, label: serviceText(x) })),
        onChange: (v) => { ui.svc = v; halt(); ui.test = null; draw(); },
      }),
      button('send', '✉ Testpaket senden', send, 'button block', { disabled: !(ui.from && ui.to) }));
  }

  function result() {
    if (!ui.test) return h('p', { class: 'firewall-result muted', text: 'Schick ein Testpaket los. Dann siehst du hier, welche Regel entscheidet.' });
    const c = way();
    const running = ui.step !== null;
    const both = legs(c).length > 1;
    return h('div', { class: `firewall-result ${running ? '' : c.ok ? 'is-ok' : 'is-bad'}` },
      h('p', { class: 'firewall-packet', text: packetText(api.state, ui.test) }),
      running ? h('p', { text: ui.phase ? 'Jetzt ist die Antwort unterwegs …' : 'Das Paket ist unterwegs …' })
        : [h('p', { class: 'firewall-verdict', text: `${c.ok ? '✓' : '✗'} ${verdict(c)}` }),
          h('p', { text: explain(api.state, c) }),
          ui.draft ? h('p', { class: 'small', text: `Deine Eingaben unter „${ui.draft.id === null ? 'Neue Regel' : 'Regel ändern'}“ zählen noch nicht. Tippe dort auf „${ui.draft.id === null ? 'Regel anlegen' : 'Übernehmen'}“.` }) : null,
          both ? h('p', { class: 'small', text: `In der Liste siehst du den Weg der Antwort: ${objectName(api.state, ui.test.dst)} → ${objectName(api.state, ui.test.src)}.` }) : null]);
  }

  // ---- rules ----
  /** A step on a rule; the list shows what came of it. */
  const step = (action, text) => {
    const done = api.act(action);
    if (!done) draw();
    else if (text) api.say(text, true);
    return done;
  };
  /** Focuses the first of these buttons that is there, else the title of the list, and returns it. */
  const focusOn = (...keys) => {
    const node = keys.map(find).find((x) => x && !x.disabled) ?? el.querySelector('#firewall-rules-title');
    node.focus({ preventScroll: true });
    return node;
  };
  const showRule = (key) => { const node = focusOn(key); intoSight(node.closest('li') ?? node); };

  function move(id, by) {
    const key = by < 0 ? 'up' : 'down';
    const before = find(key).getBoundingClientRect().top;
    if (!step({ type: 'move', id, by })) return;
    const place = api.state.rules.findIndex((r) => r.id === id) + 1;
    api.say(`Die Regel steht jetzt auf Platz ${place}.`, true);
    focusOn(key, `rule-${id}`);
    // The button stays under the finger: the next tap moves the rule again and hits nothing else.
    window.scrollBy({ top: find(key).getBoundingClientRect().top - before });
  }
  function remove(id) {
    const at = api.state.rules.findIndex((r) => r.id === id);
    if (!step({ type: 'delete', id }, 'Regel gelöscht.')) return;
    const next = api.state.rules[Math.min(at, api.state.rules.length - 1)];
    showRule(next ? `rule-${next.id}` : 'new');
  }
  function edit(rule) {
    settle();
    ui.open = null;
    ui.draft = rule ? { id: rule.id, src: rule.src, dst: rule.dst, svc: rule.svc, side: rule.side, act: rule.act } : { id: null, src: 'any', dst: 'any', svc: 'https', side: 'req', act: 'allow' };
    draw();
    openedIntoSight(el.querySelector('.firewall-editor'));
    el.querySelector('.firewall-editor h3').focus({ preventScroll: true });
  }
  function closeEditor() {
    const { id } = ui.draft;
    ui.draft = null;
    draw();
    showRule(id === null ? 'new' : `rule-${id}`); // the closed form may have been taller than the screen
  }
  /** Answers only need rules without connection tracking; an answer rule from before stays one until it is changed here. */
  const hasSide = (d) => d.svc !== 'any' && (!api.state.stateful || api.state.rules.find((r) => r.id === d.id)?.side === 'rep');
  function save() {
    const { id, ...fields } = ui.draft;
    if (!hasSide(ui.draft)) fields.side = 'req';
    const done = api.act(id === null ? { type: 'add', ...fields } : { type: 'set', id, ...fields });
    if (done === null) return; // the frame said why, the draft stays
    if (!done && id === null) { api.toast(FULL); return; } // the list got full again by an undo, the draft stays
    if (!done) { closeEditor(); return; } // nothing was changed
    ui.draft = null;
    draw();
    const saved = id ?? api.state.rules.at(-1).id;
    api.say(id === null ? `Regel ${api.state.rules.length} angelegt.` : 'Regel geändert.', true);
    showRule(`rule-${saved}`);
  }
  function editor() {
    const d = ui.draft;
    const places = objectsOf(api.state).map((x) => ({ value: x, label: x === 'lan' || x === 'dmz' ? `ganzes ${ZONES[x]}`.replace('ganzes DMZ', 'ganze DMZ') : objectName(api.state, x) }));
    const set = (key) => (v) => { d[key] = v; draw(); }; // drawn anew: a running packet may have replaced the open list
    return h('div', { class: 'firewall-editor' },
      h('h3', { tabindex: '-1', text: d.id === null ? 'Neue Regel' : `Regel ${api.state.rules.findIndex((r) => r.id === d.id) + 1} ändern` }),
      h('div', { class: 'firewall-pair' },
        selectField({ id: 'firewall-src', label: 'Quelle', value: d.src, options: places, onChange: set('src') }),
        selectField({ id: 'firewall-dst', label: 'Ziel', value: d.dst, options: places, onChange: set('dst') })),
      selectField({ id: 'firewall-svc', label: 'Dienst', value: d.svc, options: ['any', ...RULE_SERVICES].map((x) => ({ value: x, label: serviceText(x) })), onChange: set('svc') }),
      hasSide(d) ? choiceField({
        name: 'firewall-side', label: 'Welche Pakete?', value: d.side,
        options: [{ value: 'req', label: 'Anfragen (Zielport)' }, { value: 'rep', label: 'Antworten (Quellport)' }], onChange: set('side'),
      }) : null,
      choiceField({ name: 'firewall-act', label: 'Aktion', value: d.act, options: [{ value: 'allow', label: '✓ erlauben' }, { value: 'deny', label: '✗ verweigern' }], onChange: set('act') }),
      h('div', { class: 'firewall-pair' }, button('save', d.id === null ? 'Regel anlegen' : 'Übernehmen', save, 'button'), button('cancel', 'Abbrechen', closeEditor)));
  }

  function row(rule, i, trace) {
    const open = ui.open === rule.id;
    const last = api.state.rules.length - 1;
    const idle = api.mode !== 'reparieren' || api.isDone ? idleReason(api.state, rule) : null; // while a fault is searched this would name it
    const said = trace && i < trace.steps.length ? (trace.steps[i] ? `– ${missText(trace.steps[i], rule)}` : `✉ Passt. Paket wird ${trace.allow ? 'erlaubt' : 'verweigert'}.`) : null;
    return h('li', { class: `firewall-row${rule.on ? '' : ' is-off'}${open ? ' is-open' : ''}` },
      h('button', {
        type: 'button', class: 'firewall-rule', 'data-key': `rule-${rule.id}`, 'aria-expanded': open ? 'true' : 'false',
        onClick: () => { ui.open = open ? null : rule.id; draw(); intoSight(el.querySelector('.firewall-row.is-open')); },
      },
      h('span', { class: 'firewall-no' }, h('span', { class: 'visually-hidden', text: 'Regel ' }), String(i + 1)),
      h('span', { class: 'firewall-what' },
        h('span', { class: 'firewall-way', text: `${objectName(api.state, rule.src)} → ${objectName(api.state, rule.dst)}` }),
        h('span', { class: 'firewall-svc', text: ruleService(rule) })),
      h('span', { class: `firewall-act is-${rule.on ? rule.act : 'off'}`, text: rule.on ? `${rule.act === 'allow' ? '✓' : '✗'} ${ACTIONS[rule.act]}` : 'aus' })),
      said ? h('p', { class: 'firewall-trace', text: said }) : null,
      idle ? h('p', { class: 'firewall-idle', text: `! ${idle}` }) : null,
      open ? h('div', { class: 'firewall-tools' },
        button('up', '↑ Nach oben', () => move(rule.id, -1), undefined, { disabled: i === 0 }),
        button('down', '↓ Nach unten', () => move(rule.id, 1), undefined, { disabled: i === last }),
        button('edit', 'Ändern', () => edit(rule)),
        button('toggle', rule.on ? 'Ausschalten' : 'Einschalten', () => step({ type: 'toggle', id: rule.id }, rule.on ? 'Regel ausgeschaltet.' : 'Regel eingeschaltet.')),
        button('delete', 'Löschen', () => remove(rule.id))) : null);
  }

  function rules() {
    const c = way();
    const trace = c && !c.local ? legs(c)[ui.phase] : null;
    const { rules: list } = api.state;
    return h('section', { class: 'card firewall-card firewall-rules', 'aria-labelledby': 'firewall-rules-title' },
      h('h2', { tabindex: '-1', id: 'firewall-rules-title', text: 'Regeln' }),
      result(),
      h('p', { class: 'small muted', text: `Von oben nach unten, der erste Treffer entscheidet.${list.length ? ' Tippe eine Regel an, um sie zu ändern oder zu verschieben.' : ''}` }),
      h('ol', { class: 'firewall-list' },
        list.map((r, i) => row(r, i, trace)),
        h('li', { class: 'firewall-row is-end' },
          h('div', { class: 'firewall-rule' }, h('span', { class: 'firewall-no', 'aria-hidden': 'true', text: '–' }),
            h('span', { class: 'firewall-what' }, h('span', { class: 'firewall-way', text: 'Fester Schluss' }), h('span', { class: 'firewall-svc', text: 'alles Übrige (Default Deny)' })),
            h('span', { class: 'firewall-act is-deny', text: '✗ verweigern' })),
          trace && trace.hit < 0 ? h('p', { class: 'firewall-trace', text: '✉ Hier landet, was auf keine Regel passt. Paket wird verweigert.' }) : null)),
      ui.draft ? editor()
        : list.length < MAX_RULES ? button('new', '+ Neue Regel', () => edit(null), 'button block secondary')
          : h('p', { class: 'firewall-idle', text: FULL }));
  }

  function draw() {
    redraw(el, network(), rules());
    mark();
  }

  draw();
  return {
    update() {
      if (!api.state.rules.some((r) => r.id === ui.open)) ui.open = null;
      // A started rule survives other steps, unless its rule is gone or answers no longer need rules.
      if (ui.draft && ((ui.draft.id !== null && !api.state.rules.some((r) => r.id === ui.draft.id)) || (ui.draft.side === 'rep' && ui.draft.svc !== 'any' && !hasSide(ui.draft)))) ui.draft = null;
      settle();
      draw();
    },
    destroy() { halt(); press.stop(); },
  };
}
